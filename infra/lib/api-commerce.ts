import * as cdk from 'aws-cdk-lib';
import { NestedStack, NestedStackProps } from 'aws-cdk-lib';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as nodejs from 'aws-cdk-lib/aws-lambda-nodejs';
import * as apigw from 'aws-cdk-lib/aws-apigatewayv2';
import * as integrations from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as events from 'aws-cdk-lib/aws-events';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import { Construct } from 'constructs';
import * as path from 'path';

interface CommerceApiProps extends NestedStackProps {
    httpApiId: string;
    authorizerFuncArn: string;
    table: dynamodb.ITable;
    commerceTable: dynamodb.ITable;
    eventBus: events.IEventBus;
    sesEmail: string;
    uploadsBucketName: string;
    uploadsCdnUrl: string;
    uploadsBucket: s3.IBucket;
    // Cache revalidation
    revalidationSecret: secretsmanager.ISecret;
    rendererUrl?: string;
    recaptchaSecretKey?: string; // Deployment-level reCAPTCHA secret key
    // CACHE-9: physical name of the DebounceFlush function (plain string, not a construct ref —
    // avoids a nested→parent stack cycle). categories update/delete async-invoke it after the
    // fast-lane marker write so an edit's own edge drain runs in ~1s.
    debounceFlushFunctionName: string;
    // CMRC-2B (docs/slices/cmrc-2b.md): the comma list of tenant ids whose commerce writes are frozen, set on exactly
    // the five writer functions as COMMERCE_WRITE_FREEZE_TENANTS. Empty = no tenant frozen (the shipped state).
    commerceWriteFreezeTenants: string;
}

export class CommerceApi extends NestedStack {
    /**
     * The existing review moderation handler (`PUT /reviews/{id}`). Exposed so the PARENT stack
     * (the composition root) can wire the rev-2a private-quarantine grant + PRIVATE_BUCKET env
     * onto it WITHOUT a nested-stack `privateBucket` prop — grants on existing buckets to this one
     * existing function are the exact authorized rev-2a infra surface (REV2A-INFRA-SURFACE).
     */
    public readonly updateReviewFunc: nodejs.NodejsFunction;

    constructor(scope: Construct, id: string, props: CommerceApiProps) {
        super(scope, id, {
            ...props,
            description: 'AMODX Commerce API — categories, orders, customers, delivery, coupons, reviews',
        });

        cdk.Tags.of(this).add('Project', 'AMODX');
        cdk.Tags.of(this).add('Module', 'Commerce');

        const { httpApiId, authorizerFuncArn, table, eventBus, sesEmail } = props;

        const nodeProps = {
            runtime: lambda.Runtime.NODEJS_22_X,
            environment: {
                TABLE_NAME: table.tableName,
                EVENT_BUS_NAME: eventBus.eventBusName,
                // Cache revalidation
                RENDERER_URL: props.rendererUrl || '',
                REVALIDATION_SECRET_NAME: props.revalidationSecret.secretName,
            },
            bundling: { minify: true, sourceMap: true, externalModules: ['@aws-sdk/*'] },
            memorySize: 1024,
            timeout: cdk.Duration.seconds(29),
        };

        // Create authorizer for this nested stack (reuses parent's auth Lambda)
        const authorizer = new apigw.CfnAuthorizer(this, 'Authorizer', {
            apiId: httpApiId,
            authorizerType: 'REQUEST',
            name: 'CommerceAuthorizer',
            authorizerUri: `arn:aws:apigateway:${cdk.Stack.of(this).region}:lambda:path/2015-03-31/functions/${authorizerFuncArn}/invocations`,
            authorizerResultTtlInSeconds: 0,
            authorizerPayloadFormatVersion: '2.0',
            enableSimpleResponses: true,
        });

        // Grant API Gateway permission to invoke the authorizer Lambda
        new lambda.CfnPermission(this, 'AuthorizerInvokePerm', {
            action: 'lambda:InvokeFunction',
            functionName: authorizerFuncArn,
            principal: 'apigateway.amazonaws.com',
            sourceArn: `arn:aws:execute-api:${cdk.Stack.of(this).region}:${cdk.Stack.of(this).account}:${httpApiId}/authorizers/${authorizer.ref}`,
        });

        const apiArn = `arn:aws:execute-api:${cdk.Stack.of(this).region}:${cdk.Stack.of(this).account}:${httpApiId}`;

        // CACHE-9 event-driven fast lane. categories update/delete reach `enqueueEdgeInvalidation()`
        // (via `revalidateTenantPaths`), which async-invokes the DebounceFlush function so the edit's
        // own drain runs in ~1s. Give exactly those handlers the env var + a least-privilege
        // `lambda:InvokeFunction` on that one function ARN, built from the deterministic NAME (not a
        // construct ref) so there is no cross-stack cycle.
        const debounceFlushArn =
            `arn:aws:lambda:${cdk.Stack.of(this).region}:${cdk.Stack.of(this).account}:function:${props.debounceFlushFunctionName}`;
        const wireFastLaneTrigger = (fn: nodejs.NodejsFunction) => {
            fn.addEnvironment('DEBOUNCE_FLUSH_FUNCTION_NAME', props.debounceFlushFunctionName);
            fn.addToRolePolicy(new iam.PolicyStatement({
                actions: ['lambda:InvokeFunction'],
                resources: [debounceFlushArn],
            }));
        };

        // Helper: create Lambda + integration + route + invoke permission
        const addRoute = (
            routeId: string,
            routeKey: string,
            func: nodejs.NodejsFunction,
            options?: { noAuth?: boolean },
        ) => {
            const integration = new apigw.CfnIntegration(this, `${routeId}Int`, {
                apiId: httpApiId,
                integrationType: 'AWS_PROXY',
                integrationUri: func.functionArn,
                payloadFormatVersion: '2.0',
            });
            new apigw.CfnRoute(this, `${routeId}Route`, {
                apiId: httpApiId,
                routeKey,
                target: `integrations/${integration.ref}`,
                ...(options?.noAuth
                    ? { authorizationType: 'NONE' }
                    : { authorizationType: 'CUSTOM', authorizerId: authorizer.ref }),
            });
            func.addPermission(`${routeId}ApiPerm`, {
                principal: new iam.ServicePrincipal('apigateway.amazonaws.com'),
                sourceArn: `${apiArn}/*`,
            });
        };

        // ===================== CATEGORIES =====================
        const createCategoryFunc = new nodejs.NodejsFunction(this, 'CreateCategoryFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/categories/create.ts'),
            handler: 'handler',
        });
        table.grantReadWriteData(createCategoryFunc);
        props.revalidationSecret.grantRead(createCategoryFunc);  // BULK-PURGE-FOOTER-1: stored-page purge (revalidate.ts)

        const listCategoriesFunc = new nodejs.NodejsFunction(this, 'ListCategoriesFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/categories/list.ts'),
            handler: 'handler',
        });
        table.grantReadData(listCategoriesFunc);

        const getCategoryFunc = new nodejs.NodejsFunction(this, 'GetCategoryFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/categories/get.ts'),
            handler: 'handler',
        });
        table.grantReadData(getCategoryFunc);

        const updateCategoryFunc = new nodejs.NodejsFunction(this, 'UpdateCategoryFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/categories/update.ts'),
            handler: 'handler',
        });
        table.grantReadWriteData(updateCategoryFunc);
        props.revalidationSecret.grantRead(updateCategoryFunc);
        wireFastLaneTrigger(updateCategoryFunc);  // CACHE-9: async-invoke the flusher

        const deleteCategoryFunc = new nodejs.NodejsFunction(this, 'DeleteCategoryFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/categories/delete.ts'),
            handler: 'handler',
        });
        table.grantReadWriteData(deleteCategoryFunc);
        props.revalidationSecret.grantRead(deleteCategoryFunc);
        wireFastLaneTrigger(deleteCategoryFunc);  // CACHE-9: async-invoke the flusher

        addRoute('CreateCategory', 'POST /categories', createCategoryFunc);
        addRoute('ListCategories', 'GET /categories', listCategoriesFunc);
        addRoute('GetCategory', 'GET /categories/{id}', getCategoryFunc);
        addRoute('UpdateCategory', 'PUT /categories/{id}', updateCategoryFunc);
        addRoute('DeleteCategory', 'DELETE /categories/{id}', deleteCategoryFunc);

        // ===================== PUBLIC PRODUCTS + CATEGORIES =====================
        const publicListProductsFunc = new nodejs.NodejsFunction(this, 'PublicListProductsFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/products/public-list.ts'),
            handler: 'handler',
        });
        table.grantReadData(publicListProductsFunc);

        const publicGetProductFunc = new nodejs.NodejsFunction(this, 'PublicGetProductFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/products/public-get.ts'),
            handler: 'handler',
        });
        table.grantReadData(publicGetProductFunc);

        const publicListCategoriesFunc = new nodejs.NodejsFunction(this, 'PublicListCategoriesFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/categories/public-list.ts'),
            handler: 'handler',
        });
        table.grantReadData(publicListCategoriesFunc);

        const publicGetCategoryFunc = new nodejs.NodejsFunction(this, 'PublicGetCategoryFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/categories/public-get.ts'),
            handler: 'handler',
        });
        table.grantReadData(publicGetCategoryFunc);

        addRoute('PublicListProducts', 'GET /public/products', publicListProductsFunc, { noAuth: true });
        addRoute('PublicGetProduct', 'GET /public/products/{slug}', publicGetProductFunc, { noAuth: true });
        addRoute('PublicListCategories', 'GET /public/categories', publicListCategoriesFunc, { noAuth: true });
        addRoute('PublicGetCategory', 'GET /public/categories/{slug}', publicGetCategoryFunc, { noAuth: true });

        // ===================== ORDERS =====================
        const createOrderFunc = new nodejs.NodejsFunction(this, 'CreateOrderFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/orders/create.ts'),
            handler: 'handler',
            environment: {
                ...nodeProps.environment,
                SES_FROM_EMAIL: sesEmail,
                ...(props.recaptchaSecretKey ? { RECAPTCHA_SECRET_KEY: props.recaptchaSecretKey } : {}),
            },
        });
        table.grantReadWriteData(createOrderFunc);
        // SECURITY: Scope SES to verified identity only
        const sesIdentityArn = `arn:aws:ses:${cdk.Stack.of(this).region}:${cdk.Stack.of(this).account}:identity/${sesEmail}`;
        createOrderFunc.addToRolePolicy(new iam.PolicyStatement({
            actions: ['ses:SendEmail'],
            resources: [sesIdentityArn],
        }));

        const listOrdersFunc = new nodejs.NodejsFunction(this, 'ListOrdersFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/orders/list.ts'),
            handler: 'handler',
        });

        const getOrderFunc = new nodejs.NodejsFunction(this, 'GetOrderFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/orders/get.ts'),
            handler: 'handler',
        });

        const updateOrderStatusFunc = new nodejs.NodejsFunction(this, 'UpdateOrderStatusFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/orders/update-status.ts'),
            handler: 'handler',
            environment: {
                ...nodeProps.environment,
                SES_FROM_EMAIL: sesEmail,
            },
        });
        table.grantReadWriteData(updateOrderStatusFunc);
        updateOrderStatusFunc.addToRolePolicy(new iam.PolicyStatement({
            actions: ['ses:SendEmail'],
            resources: [sesIdentityArn],
        }));

        const updateOrderFunc = new nodejs.NodejsFunction(this, 'UpdateOrderFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/orders/update.ts'),
            handler: 'handler',
            environment: {
                ...nodeProps.environment,
                SES_FROM_EMAIL: sesEmail, // PAY-1: the "paid" order mail (orders/update.ts sendPaidMail)
            },
        });
        table.grantReadWriteData(updateOrderFunc);
        updateOrderFunc.addToRolePolicy(new iam.PolicyStatement({
            actions: ['ses:SendEmail'],
            resources: [sesIdentityArn],
        }));

        const publicGetOrderFunc = new nodejs.NodejsFunction(this, 'PublicGetOrderFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/orders/public-get.ts'),
            handler: 'handler',
        });

        addRoute('ListOrders', 'GET /orders', listOrdersFunc);
        addRoute('GetOrder', 'GET /orders/{id}', getOrderFunc);
        addRoute('UpdateOrderStatus', 'PUT /orders/{id}/status', updateOrderStatusFunc);
        addRoute('UpdateOrder', 'PUT /orders/{id}', updateOrderFunc);
        addRoute('CreateOrder', 'POST /public/orders', createOrderFunc, { noAuth: true });
        addRoute('PublicGetOrder', 'GET /public/orders/{id}', publicGetOrderFunc, { noAuth: true });

        // ===================== CUSTOMERS =====================
        const listCustomersFunc = new nodejs.NodejsFunction(this, 'ListCustomersFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/customers/list.ts'),
            handler: 'handler',
        });

        const getCustomerFunc = new nodejs.NodejsFunction(this, 'GetCustomerFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/customers/get.ts'),
            handler: 'handler',
        });

        const updateCustomerFunc = new nodejs.NodejsFunction(this, 'UpdateCustomerFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/customers/update.ts'),
            handler: 'handler',
        });

        addRoute('ListCustomers', 'GET /customers', listCustomersFunc);
        addRoute('GetCustomer', 'GET /customers/{email}', getCustomerFunc);
        addRoute('UpdateCustomer', 'PUT /customers/{email}', updateCustomerFunc);

        // Public customer profile update (self-service)
        const publicUpdateCustomerFunc = new nodejs.NodejsFunction(this, 'PublicUpdateCustomerFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/customers/public-update.ts'),
            handler: 'handler',
        });

        // SECURITY: Requires auth (renderer sends x-api-key). Was previously noAuth — see Finding 2 remediation.
        addRoute('PublicUpdateCustomer', 'POST /public/customers/profile', publicUpdateCustomerFunc);

        // Customer self-service READS for the renderer (CMRC-1B, CMRC-1L; docs/slices/cmrc-1.md § 5.8): the account
        // pages' order history and profile, and (CMRC-1L) the order of the order confirmation and tracking pages. The
        // renderer no longer reads these items from DynamoDB; it calls these routes with its key. The functions only
        // read the private table: `COMMERCE_TABLE_NAME` alone (no event bus, no revalidation variables — they publish nothing and
        // purge nothing), `grantReadData` alone (no write, no SES, no secret).
        // Behind the authorizer (never `noAuth`); the HANDLER admits the RENDERER role only. The two account reads
        // take the email from the validated session (PD-002); the order lookup takes the order id and the email from
        // the page address — a recorded exception to PD-002 (docs/platform-decisions.md, amendment of 2026-11-28).
        const selfServiceReadProps = {
            ...nodeProps,
            environment: {},
            entry: path.join(__dirname, '../../backend/src/customers/self-service.ts'),
        };
        const customerOrderHistoryFunc = new nodejs.NodejsFunction(this, 'CustomerOrderHistoryFunc', {
            ...selfServiceReadProps,
            handler: 'orderHistoryHandler',
        });

        const customerProfileReadFunc = new nodejs.NodejsFunction(this, 'CustomerProfileReadFunc', {
            ...selfServiceReadProps,
            handler: 'profileReadHandler',
        });

        const customerOrderLookupFunc = new nodejs.NodejsFunction(this, 'CustomerOrderLookupFunc', {
            ...selfServiceReadProps,
            handler: 'orderLookupHandler',
        });

        addRoute('CustomerOrderHistory', 'POST /customer/order-history', customerOrderHistoryFunc);
        addRoute('CustomerProfileRead', 'POST /customer/profile-read', customerProfileReadFunc);
        addRoute('CustomerOrderLookup', 'POST /customer/order-lookup', customerOrderLookupFunc);

        // ===================== DELIVERY =====================
        const getDeliveryConfigFunc = new nodejs.NodejsFunction(this, 'GetDeliveryConfigFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/delivery/get.ts'),
            handler: 'handler',
        });
        table.grantReadData(getDeliveryConfigFunc);

        const updateDeliveryConfigFunc = new nodejs.NodejsFunction(this, 'UpdateDeliveryConfigFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/delivery/update.ts'),
            handler: 'handler',
        });
        table.grantReadWriteData(updateDeliveryConfigFunc);

        const availableDatesFunc = new nodejs.NodejsFunction(this, 'AvailableDatesFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/delivery/available-dates.ts'),
            handler: 'handler',
        });
        table.grantReadData(availableDatesFunc);

        addRoute('GetDeliveryConfig', 'GET /delivery/config', getDeliveryConfigFunc);
        addRoute('UpdateDeliveryConfig', 'PUT /delivery/config', updateDeliveryConfigFunc);
        addRoute('AvailableDates', 'GET /public/delivery/dates', availableDatesFunc, { noAuth: true });

        // ===================== COUPONS =====================
        const createCouponFunc = new nodejs.NodejsFunction(this, 'CreateCouponFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/coupons/create.ts'),
            handler: 'handler',
        });
        table.grantReadWriteData(createCouponFunc);

        const listCouponsFunc = new nodejs.NodejsFunction(this, 'ListCouponsFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/coupons/list.ts'),
            handler: 'handler',
        });
        table.grantReadData(listCouponsFunc);

        const getCouponFunc = new nodejs.NodejsFunction(this, 'GetCouponFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/coupons/get.ts'),
            handler: 'handler',
        });
        table.grantReadData(getCouponFunc);

        const updateCouponFunc = new nodejs.NodejsFunction(this, 'UpdateCouponFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/coupons/update.ts'),
            handler: 'handler',
        });
        table.grantReadWriteData(updateCouponFunc);

        const deleteCouponFunc = new nodejs.NodejsFunction(this, 'DeleteCouponFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/coupons/delete.ts'),
            handler: 'handler',
        });
        table.grantReadWriteData(deleteCouponFunc);

        const validateCouponFunc = new nodejs.NodejsFunction(this, 'ValidateCouponFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/coupons/public-validate.ts'),
            handler: 'handler',
            environment: {
                ...nodeProps.environment,
                ...(props.recaptchaSecretKey ? { RECAPTCHA_SECRET_KEY: props.recaptchaSecretKey } : {}),
            },
        });
        table.grantReadData(validateCouponFunc);

        addRoute('CreateCoupon', 'POST /coupons', createCouponFunc);
        addRoute('ListCoupons', 'GET /coupons', listCouponsFunc);
        addRoute('GetCoupon', 'GET /coupons/{id}', getCouponFunc);
        addRoute('UpdateCoupon', 'PUT /coupons/{id}', updateCouponFunc);
        addRoute('DeleteCoupon', 'DELETE /coupons/{id}', deleteCouponFunc);
        addRoute('ValidateCoupon', 'POST /public/coupons/validate', validateCouponFunc, { noAuth: true });

        // ===================== REVIEWS =====================
        const createReviewFunc = new nodejs.NodejsFunction(this, 'CreateReviewFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/reviews/create.ts'),
            handler: 'handler',
        });
        table.grantWriteData(createReviewFunc);
        table.grant(createReviewFunc, 'dynamodb:GetItem');  // BULK-PURGE-FOOTER-1 (ruling BPF1-REVIEWS-READ = A, least privilege): the stored-page purge reads the tenant record once (revalidate.ts getTenantRouting) — GetItem only, not a read-write upgrade
        props.revalidationSecret.grantRead(createReviewFunc);  // BULK-PURGE-FOOTER-1: stored-page purge (revalidate.ts)

        const listReviewsFunc = new nodejs.NodejsFunction(this, 'ListReviewsFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/reviews/list.ts'),
            handler: 'handler',
        });
        table.grantReadData(listReviewsFunc);

        // rev-2a (REV2A-INFRA-SURFACE = option B, human-ratified): the review-image approval action
        // rides THIS existing moderation handler additively (PUT /reviews/{id}, `action:
        // "approve-image"`) — no dedicated Lambda, no new route. On approval it may promote the
        // staged ORIGINAL from the PRIVATE quarantine to the PUBLIC assets bucket (moderation-only
        // pipeline, D-REV-4 SUPERSEDED — no byte-screen). The PUBLIC-bucket grant + env are wired
        // here (using the pre-existing `uploadsBucket` prop the nested stack already carries). The
        // PRIVATE-bucket read grant + PRIVATE_BUCKET env are wired in the PARENT stack against
        // `updateReviewFunc` (exposed above), so this nested stack needs NO `privateBucket` prop
        // (REV2A-INFRA-SURFACE removal). No native image-decode dependency anywhere — it was removed
        // from the backend entirely (D-REV-4 SUPERSEDED).
        const updateReviewFunc = new nodejs.NodejsFunction(this, 'UpdateReviewFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/reviews/update.ts'),
            handler: 'handler',
            environment: {
                ...nodeProps.environment,
                UPLOADS_BUCKET: props.uploadsBucketName,
                UPLOADS_CDN_URL: props.uploadsCdnUrl,
            },
        });
        this.updateReviewFunc = updateReviewFunc;
        table.grantReadWriteData(updateReviewFunc);
        props.revalidationSecret.grantRead(updateReviewFunc);  // BULK-PURGE-FOOTER-1: stored-page purge (revalidate.ts)
        // rev-2a LEAST-PRIVILEGE (REV2A-INFRA-SURFACE, review-2 blocking finding): the promotion
        // path (backend/src/lib/review-media.ts) touches the PUBLIC bucket with EXACTLY three object
        // operations — CopyObject writes the promoted original (`s3:PutObject`), HeadObject reads its
        // true size (`s3:GetObject`), and the concurrency-guard rollback removes an orphaned copy
        // (`s3:DeleteObject`). `grantReadWrite` was refused here: it also confers bucket-list,
        // multipart-abort, tagging, retention, legal-hold and version-delete — actions this handler
        // never issues, that would let a defect in it enumerate or mutate any tenant's public assets.
        // Object-scoped, three actions, nothing else. Pinned by infra/test/amodx-stack.test.ts (rev2a-iam).
        updateReviewFunc.addToRolePolicy(new iam.PolicyStatement({
            actions: ['s3:PutObject', 's3:GetObject', 's3:DeleteObject'],
            resources: [`${props.uploadsBucket.bucketArn}/*`],
        }));

        const deleteReviewFunc = new nodejs.NodejsFunction(this, 'DeleteReviewFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/reviews/delete.ts'),
            handler: 'handler',
        });
        table.grantWriteData(deleteReviewFunc);
        table.grant(deleteReviewFunc, 'dynamodb:GetItem');  // BULK-PURGE-FOOTER-1 (ruling BPF1-REVIEWS-READ = A, least privilege): the stored-page purge reads the tenant record once (revalidate.ts getTenantRouting) — GetItem only, not a read-write upgrade
        props.revalidationSecret.grantRead(deleteReviewFunc);  // BULK-PURGE-FOOTER-1: stored-page purge (revalidate.ts)

        const publicListReviewsFunc = new nodejs.NodejsFunction(this, 'PublicListReviewsFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/reviews/public-list.ts'),
            handler: 'handler',
        });
        table.grantReadData(publicListReviewsFunc);

        addRoute('CreateReview', 'POST /reviews', createReviewFunc);
        addRoute('ListReviews', 'GET /reviews', listReviewsFunc);
        // PUT /reviews/{id} carries BOTH the field update and the rev-2a `action: "approve-image"`
        // promotion action on one contract — no separate route (REV2A-INFRA-SURFACE option B).
        addRoute('UpdateReview', 'PUT /reviews/{id}', updateReviewFunc);
        // rev-3 moderator VIEW route: a short-lived presigned GET for a review image (the PRIVATE
        // staged original of a pending photo, or the public CDN URL once approved). It rides the SAME
        // updateReviewFunc — which already carries PRIVATE_BUCKET env, `s3:GetObject` on
        // `review-staging/*`, and UPLOADS_CDN_URL (rev-2a composition-root wiring) — so NO new
        // deployable unit and NO new grant: the ONLY infra rev-3 adds is this route. The handler
        // dispatches on the GET method to bypass withInvalidation (a view is not a mutation).
        addRoute('ReviewImageViewUrl', 'GET /reviews/{id}/image-view-url', updateReviewFunc);
        addRoute('DeleteReview', 'DELETE /reviews/{id}', deleteReviewFunc);
        addRoute('PublicListReviews', 'GET /public/reviews/{productId}', publicListReviewsFunc, { noAuth: true });

        // ===================== REPORTS =====================
        const reportsSummaryFunc = new nodejs.NodejsFunction(this, 'ReportsSummaryFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/reports/summary.ts'),
            handler: 'handler',
        });

        addRoute('ReportsSummary', 'GET /reports/summary', reportsSummaryFunc);

        // CMRC-4: one allowlist for the binding, the grant and the freeze. Absent means no access.
        const commerceAccess = new Map<nodejs.NodejsFunction, 'read' | 'readWrite'>([
            [createOrderFunc, 'readWrite'], [updateOrderStatusFunc, 'readWrite'], [updateOrderFunc, 'readWrite'],
            [updateCustomerFunc, 'readWrite'], [publicUpdateCustomerFunc, 'readWrite'],
            [listOrdersFunc, 'read'], [getOrderFunc, 'read'], [publicGetOrderFunc, 'read'],
            [listCustomersFunc, 'read'], [getCustomerFunc, 'read'], [reportsSummaryFunc, 'read'],
            [customerOrderHistoryFunc, 'read'], [customerProfileReadFunc, 'read'], [customerOrderLookupFunc, 'read'],
        ]);
        for (const [fn, access] of commerceAccess) {
            fn.addEnvironment('COMMERCE_TABLE_NAME', props.commerceTable.tableName);
            switch (access) {
                case 'read': props.commerceTable.grantReadData(fn); break;
                case 'readWrite':
                    props.commerceTable.grantReadWriteData(fn);
                    fn.addEnvironment('COMMERCE_WRITE_FREEZE_TENANTS', props.commerceWriteFreezeTenants);
                    break;
            }
        }

        // ===================== BULK PRICE ADJUSTMENT =====================
        const bulkPriceFunc = new nodejs.NodejsFunction(this, 'BulkPriceFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/products/bulk-price.ts'),
            handler: 'handler',
            timeout: cdk.Duration.minutes(5),
        });
        table.grantReadWriteData(bulkPriceFunc);
        props.revalidationSecret.grantRead(bulkPriceFunc);  // BULK-PURGE-FOOTER-1: stored-page purge (revalidate.ts)

        addRoute('BulkPrice', 'POST /products/bulk-price', bulkPriceFunc);

        // ===================== WOOCOMMERCE IMPORT =====================
        const wooImportFunc = new nodejs.NodejsFunction(this, 'WooImportFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/import/woocommerce.ts'),
            handler: 'handler',
            timeout: cdk.Duration.minutes(10),
            memorySize: 1024,
            environment: {
                ...nodeProps.environment,
                UPLOADS_BUCKET: props.uploadsBucketName,
                UPLOADS_CDN_URL: props.uploadsCdnUrl,
            },
        });
        table.grantReadWriteData(wooImportFunc);
        props.revalidationSecret.grantRead(wooImportFunc);  // BULK-PURGE-FOOTER-1: stored-page purge (revalidate.ts)
        props.uploadsBucket.grantReadWrite(wooImportFunc);

        addRoute('WooImport', 'POST /import/woocommerce', wooImportFunc);

        // Grant EventBus permissions to all Lambdas in this stack — except the three customer read functions of
        // CMRC-1B, CMRC-1L: they publish no audit event (they have no EVENT_BUS_NAME), so they get no `events:PutEvents`
        // (docs/slices/cmrc-4.md: commerce-table read and nothing else).
        const publishNoEvent: Construct[] = [customerOrderHistoryFunc, customerProfileReadFunc, customerOrderLookupFunc];
        this.node.children.forEach(child => {
            if (child instanceof nodejs.NodejsFunction && !publishNoEvent.includes(child)) {
                eventBus.grantPutEventsTo(child);
            }
        });
    }
}
