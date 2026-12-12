import * as cdk from 'aws-cdk-lib';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as nodejs from 'aws-cdk-lib/aws-lambda-nodejs';
import * as apigw from 'aws-cdk-lib/aws-apigatewayv2';
import * as integrations from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as events from 'aws-cdk-lib/aws-events';
import { Construct } from 'constructs';
import * as path from 'path';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as iam from 'aws-cdk-lib/aws-iam';
import { HttpLambdaAuthorizer, HttpLambdaResponseType } from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import { CatalogApi } from './api-catalog';

interface AmodxApiProps {
    table: dynamodb.Table;
    commerceTable: dynamodb.ITable;
    userPoolId: string;
    userPoolClientId: string;
    masterKeySecret: secretsmanager.ISecret;
    rendererKeySecret: secretsmanager.ISecret; // Phase 2.1: Restricted key for renderer
    revalidationSecret: secretsmanager.ISecret; // Phase 4: Cache invalidation auth
    uploadsBucket: s3.IBucket;
    privateBucket: s3.IBucket;
    uploadsCdnUrl: string;
    eventBus: events.IEventBus;
    sesEmail: string;
    adminDomain?: string;
    tenantDomains?: string[]; // Phase 6.2: Tenant domains for CORS
    additionalCorsOrigins?: string[]; // Phase 6.2: CloudFront URLs, staging domains, etc.
    rendererUrl?: string; // Phase 4: For cache revalidation calls
    recaptchaSecretKey?: string; // Deployment-level reCAPTCHA secret key
    publicPoolId?: string; // Public Cognito pool for customer auth (optional, wired when available)
    publicPoolClientId?: string; // Public Cognito pool client ID
    // INFRA-SPLIT-1 v2: the catalog group's Lambda Functions live in this NestedStack (instantiated
    // in the composition root, amodx-stack.ts, alongside CommerceApi/EngagementApi). AmodxApi keeps
    // the catalog ROUTES/INTEGRATIONS/PERMISSIONS and points them at these moved functions via
    // `catalog.*` — a cross-stack Fn::GetAtt. Passed IN (not constructed here) so all nested stacks
    // are owned by the one composition root. See api-catalog.ts and amodx-stack.ts.
    catalog: CatalogApi;
}

export class AmodxApi extends Construct {
    public readonly httpApi: apigw.HttpApi;
    public readonly authorizerFuncArn: string;

    constructor(scope: Construct, id: string, props: AmodxApiProps) {
        super(scope, id);

        // SECURITY: Explicit origins only - no wildcard fallback
        // Phase 6.2: Include tenant domains for public routes (checkout, forms)
        const allowedOrigins = [
            'http://localhost:3000',
            'http://localhost:5173',
            'http://localhost:4321', // Astro dev
        ];

        if (props.adminDomain) {
            allowedOrigins.push(`https://${props.adminDomain}`);
            // Also allow root domain (without admin. prefix) for renderer API calls
            const rootDomain = props.adminDomain.replace('admin.', '');
            allowedOrigins.push(`https://${rootDomain}`);
            // Note: API Gateway V2 doesn't support wildcards in CORS origins
            // Tenant domains must be listed explicitly via props.tenantDomains
        }

        // Phase 6.2: Add tenant domains for CORS
        if (props.tenantDomains && props.tenantDomains.length > 0) {
            for (const domain of props.tenantDomains) {
                allowedOrigins.push(`https://${domain}`);
            }
        }

        // Phase 6.2: Add additional origins (CloudFront URLs, staging domains, etc.)
        if (props.additionalCorsOrigins && props.additionalCorsOrigins.length > 0) {
            for (const origin of props.additionalCorsOrigins) {
                allowedOrigins.push(origin);
            }
        }

        // 1. Authorizer
        const authorizerFunc = new nodejs.NodejsFunction(this, 'AuthorizerFunc', {
            runtime: lambda.Runtime.NODEJS_22_X,
            entry: path.join(__dirname, '../../backend/src/auth/authorizer.ts'),
            handler: 'handler',
            environment: {
                USER_POOL_ID: props.userPoolId,
                USER_POOL_CLIENT_ID: props.userPoolClientId,
                MASTER_KEY_SECRET_NAME: props.masterKeySecret.secretName,
                RENDERER_KEY_SECRET_NAME: props.rendererKeySecret.secretName, // Phase 2.1
                // SERVICE-ACCOUNT-1: service-key lookup by hash, once-a-day use mark, SERVICE_KEY_USED audit.
                TABLE_NAME: props.table.tableName,
                EVENT_BUS_NAME: props.eventBus.eventBusName,
                // Public Cognito pool for customer auth — both must be set or neither.
                // Authorizer validates pairing at cold start and fails closed on mismatch.
                ...(props.publicPoolId && props.publicPoolClientId ? {
                    PUBLIC_POOL_ID: props.publicPoolId,
                    PUBLIC_POOL_CLIENT_ID: props.publicPoolClientId,
                } : {}),
            },
            bundling: { minify: true, sourceMap: true, externalModules: ['@aws-sdk/*'] },
        });
        props.masterKeySecret.grantRead(authorizerFunc);
        props.rendererKeySecret.grantRead(authorizerFunc); // Phase 2.1
        // SERVICE-ACCOUNT-1: GetItem on the key's lookup item + UpdateItem of lastUsedAt/lastUsedDay.
        // PutEvents for the audit entry comes from the stack-wide grant at the end of this constructor.
        props.table.grantReadWriteData(authorizerFunc);

        const authorizer = new HttpLambdaAuthorizer('AmodxAuthorizer', authorizerFunc, {
            responseTypes: [HttpLambdaResponseType.SIMPLE],
            resultsCacheTtl: cdk.Duration.minutes(0),
            identitySource: ['$request.header.Authorization', '$request.header.x-api-key'],
        });
        this.authorizerFuncArn = authorizerFunc.functionArn;

        // 2. HTTP API with rate limiting
        this.httpApi = new apigw.HttpApi(this, 'AmodxHttpApi', {
            defaultAuthorizer: authorizer,
            corsPreflight: {
                allowOrigins: allowedOrigins,
                allowMethods: [apigw.CorsHttpMethod.GET, apigw.CorsHttpMethod.POST, apigw.CorsHttpMethod.PUT, apigw.CorsHttpMethod.DELETE],
                allowHeaders: ['Content-Type', 'Authorization', 'x-tenant-id', 'x-api-key'],
            },
        });

        // SECURITY: Add rate limiting via default stage throttling
        const stage = this.httpApi.defaultStage?.node.defaultChild as apigw.CfnStage;
        if (stage) {
            stage.defaultRouteSettings = {
                throttlingBurstLimit: 100,  // Max concurrent requests
                throttlingRateLimit: 50,    // Requests per second
            };
        }

        // --- SHARED PROPS (THE FIX) ---
        const nodeProps = {
            runtime: lambda.Runtime.NODEJS_22_X,
            environment: {
                TABLE_NAME: props.table.tableName,
                EVENT_BUS_NAME: props.eventBus.eventBusName,
                // Phase 4: Cache revalidation
                RENDERER_URL: props.rendererUrl || '',
                REVALIDATION_SECRET_NAME: props.revalidationSecret.secretName,
            },
            bundling: { minify: true, sourceMap: true, externalModules: ['@aws-sdk/*'] },
            memorySize: 1024,           // <--- 1024MB RAM
            timeout: cdk.Duration.seconds(29), // <--- 29s Timeout
        };

        // --- CATALOG GROUP (INFRA-SPLIT-1 v2) ---
        // The content (6), redirects (2, REDIRECT-1), products (5) and import (5) Lambda Functions moved OUT of this parent
        // template into the CatalogApi NestedStack to relieve CloudFormation's 500-resource ceiling
        // (email-2 synth hit 501). CatalogApi is instantiated in the composition root
        // (amodx-stack.ts), like CommerceApi/EngagementApi, and handed in via `props.catalog` — the
        // one place that owns every nested stack. AmodxApi keeps every catalog Route + Integration +
        // Permission HERE, unchanged, and points its integrations at the moved functions via
        // `catalog.*` — a cross-stack Fn::GetAtt reference. This is the FUNCTIONS-ONLY split: moving
        // the routes too collides on the shared HttpApi route key (proven on staging v1). The routes
        // keep the HttpApi default authorizer; CatalogApi carries no authorizer of its own. See
        // api-catalog.ts.
        const catalog = props.catalog;

        // --- CONTENT API (routes only; functions live in CatalogApi) ---
        this.httpApi.addRoutes({
            path: '/content',
            methods: [apigw.HttpMethod.POST],
            integration: new integrations.HttpLambdaIntegration('CreateContentInt', catalog.createContentFunc),
        });
        this.httpApi.addRoutes({
            path: '/content',
            methods: [apigw.HttpMethod.GET],
            integration: new integrations.HttpLambdaIntegration('ListContentInt', catalog.listContentFunc),
        });
        this.httpApi.addRoutes({
            path: '/content/{id}',
            methods: [apigw.HttpMethod.GET],
            integration: new integrations.HttpLambdaIntegration('GetContentInt', catalog.getContentFunc),
        });
        this.httpApi.addRoutes({
            path: '/content/{id}',
            methods: [apigw.HttpMethod.PUT],
            integration: new integrations.HttpLambdaIntegration('UpdateContentInt', catalog.updateContentFunc),
        });
        this.httpApi.addRoutes({
            path: '/content/{id}/versions',
            methods: [apigw.HttpMethod.GET],
            integration: new integrations.HttpLambdaIntegration('ListHistoryInt', catalog.listHistoryFunc),
        });
        this.httpApi.addRoutes({
            path: '/content/{id}/restore',
            methods: [apigw.HttpMethod.POST],
            integration: new integrations.HttpLambdaIntegration('RestoreContentInt', catalog.restoreContentFunc),
        });

        // --- REDIRECTS API (REDIRECT-1; routes only, functions live in CatalogApi). The list is the existing
        // GET /content?type=Redirect. Gain at the cdk-diff gate: owners keep old addresses.
        this.httpApi.addRoutes({
            path: '/redirects',
            methods: [apigw.HttpMethod.POST],
            integration: new integrations.HttpLambdaIntegration('CreateRedirectInt', catalog.createRedirectFunc),
        });
        this.httpApi.addRoutes({
            path: '/redirects',
            methods: [apigw.HttpMethod.DELETE],
            integration: new integrations.HttpLambdaIntegration('DeleteRedirectInt', catalog.deleteRedirectFunc),
        });

        // --- CONTEXT API ---
        const createContextFunc = new nodejs.NodejsFunction(this, 'CreateContextFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/context/create.ts'),
            handler: 'handler',
        });
        props.table.grantWriteData(createContextFunc);

        const listContextFunc = new nodejs.NodejsFunction(this, 'ListContextFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/context/list.ts'),
            handler: 'handler',
        });
        props.table.grantReadData(listContextFunc);

        const updateContextFunc = new nodejs.NodejsFunction(this, 'UpdateContextFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/context/update.ts'),
            handler: 'handler',
        });
        props.table.grantReadWriteData(updateContextFunc);

        const deleteContextFunc = new nodejs.NodejsFunction(this, 'DeleteContextFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/context/delete.ts'),
            handler: 'handler',
        });
        props.table.grantWriteData(deleteContextFunc);

        const getContextFunc = new nodejs.NodejsFunction(this, 'GetContextFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/context/get.ts'),
            handler: 'handler',
        });
        props.table.grantReadData(getContextFunc);

        this.httpApi.addRoutes({
            path: '/context',
            methods: [apigw.HttpMethod.POST],
            integration: new integrations.HttpLambdaIntegration('CreateContextInt', createContextFunc),
        });
        this.httpApi.addRoutes({
            path: '/context',
            methods: [apigw.HttpMethod.GET],
            integration: new integrations.HttpLambdaIntegration('ListContextInt', listContextFunc),
        });
        this.httpApi.addRoutes({
            path: '/context/{id}',
            methods: [apigw.HttpMethod.PUT],
            integration: new integrations.HttpLambdaIntegration('UpdateContextInt', updateContextFunc),
        });
        this.httpApi.addRoutes({
            path: '/context/{id}',
            methods: [apigw.HttpMethod.DELETE],
            integration: new integrations.HttpLambdaIntegration('DeleteContextInt', deleteContextFunc),
        });
        this.httpApi.addRoutes({
            path: '/context/{id}',
            methods: [apigw.HttpMethod.GET],
            integration: new integrations.HttpLambdaIntegration('GetContextInt', getContextFunc),
        });

        // --- SETTINGS ---
        const getSettingsFunc = new nodejs.NodejsFunction(this, 'GetSettingsFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/tenant/settings.ts'),
            handler: 'getHandler',
        });
        props.table.grantReadData(getSettingsFunc);

        const updateSettingsFunc = new nodejs.NodejsFunction(this, 'UpdateSettingsFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/tenant/settings.ts'),
            handler: 'updateHandler',
        });
        props.table.grantReadWriteData(updateSettingsFunc);
        props.revalidationSecret.grantRead(updateSettingsFunc);  // BULK-PURGE-FOOTER-1: stored-page purge (revalidate.ts)

        this.httpApi.addRoutes({
            path: '/settings',
            methods: [apigw.HttpMethod.GET],
            integration: new integrations.HttpLambdaIntegration('GetSettingsInt', getSettingsFunc),
        });
        this.httpApi.addRoutes({
            path: '/settings',
            methods: [apigw.HttpMethod.PUT],
            integration: new integrations.HttpLambdaIntegration('UpdateSettingsInt', updateSettingsFunc),
        });

        // --- SETTINGS SECRETS (privileged, TENANT_ADMIN/GLOBAL_ADMIN only) ---
        const getSettingsSecretsFunc = new nodejs.NodejsFunction(this, 'GetSettingsSecretsFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/tenant/settings-secrets.ts'),
            handler: 'handler',
        });
        props.table.grantReadData(getSettingsSecretsFunc);

        this.httpApi.addRoutes({
            path: '/settings/secrets',
            methods: [apigw.HttpMethod.GET],
            integration: new integrations.HttpLambdaIntegration('GetSettingsSecretsInt', getSettingsSecretsFunc),
        });

        // --- EMAIL (email-2: guided DNS read-only checker) ---
        // Read-only. Grants ReadData because the handler Gets the tenant record to derive
        // the domain server-side; it performs public DNS lookups but writes nothing.
        const emailDnsCheckFunc = new nodejs.NodejsFunction(this, 'EmailDnsCheckFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/email/dns-check.ts'),
            handler: 'handler',
        });
        props.table.grantReadData(emailDnsCheckFunc);

        this.httpApi.addRoutes({
            path: '/email/dns-check',
            methods: [apigw.HttpMethod.POST],
            integration: new integrations.HttpLambdaIntegration('EmailDnsCheckInt', emailDnsCheckFunc),
        });

        // --- CONTACT ---
        const contactFunc = new nodejs.NodejsFunction(this, 'ContactFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/contact/send.ts'),
            handler: 'handler',
            environment: {
                ...nodeProps.environment,
                SES_FROM_EMAIL: props.sesEmail,
                ...(props.recaptchaSecretKey ? { RECAPTCHA_SECRET_KEY: props.recaptchaSecretKey } : {}),
            }
        });
        // SECURITY: Scope SES to verified identity only
        const sesIdentityArn = `arn:aws:ses:${cdk.Stack.of(this).region}:${cdk.Stack.of(this).account}:identity/${props.sesEmail}`;
        contactFunc.addToRolePolicy(new iam.PolicyStatement({
            actions: ['ses:SendEmail', 'ses:SendRawEmail'],
            resources: [sesIdentityArn],
        }));
        props.table.grantReadWriteData(contactFunc); // Reads tenant config + writes Lead record

        this.httpApi.addRoutes({
            path: '/contact',
            methods: [apigw.HttpMethod.POST],
            integration: new integrations.HttpLambdaIntegration('ContactInt', contactFunc),
        });

        // --- CONSENT ---
        const consentFunc = new nodejs.NodejsFunction(this, 'ConsentFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/consent/create.ts'),
            handler: 'handler',
        });
        props.table.grantReadWriteData(consentFunc); // Writes consent + reads GSI_Domain for tenant verification

        this.httpApi.addRoutes({
            path: '/consent',
            methods: [apigw.HttpMethod.POST],
            integration: new integrations.HttpLambdaIntegration('ConsentInt', consentFunc),
        });

        // --- IMPORT (routes only; ImportFunc/MediaImportFunc/ReviewImportFunc/GlamPricelistImportFunc live in CatalogApi) ---
        // The import-family functions (wordpress, media, reviews) and their grants/IAM moved to the
        // CatalogApi NestedStack verbatim (INFRA-SPLIT-1 v2). Routes + integrations + permissions stay
        // here with unchanged keys/logical ids. WooImportFunc is UNRELATED — it lives in the Commerce
        // NestedStack and is out of scope.
        this.httpApi.addRoutes({
            path: '/import/wordpress',
            methods: [apigw.HttpMethod.POST],
            integration: new integrations.HttpLambdaIntegration('ImportInt', catalog.importFunc),
        });
        this.httpApi.addRoutes({
            path: '/import/media',
            methods: [apigw.HttpMethod.POST],
            integration: new integrations.HttpLambdaIntegration('MediaImportInt', catalog.mediaImportFunc),
        });
        this.httpApi.addRoutes({
            path: '/import/reviews',
            methods: [apigw.HttpMethod.POST],
            integration: new integrations.HttpLambdaIntegration('ReviewImportInt', catalog.reviewImportFunc),
        });
        // CAT-IMPORT-1: the glam pricelist import (function in CatalogApi, route + integration here like its siblings).
        // Service keys reach it only with `catalog:write` (SERVICE_ROUTE_SCOPES, backend/src/auth/policy.ts).
        this.httpApi.addRoutes({
            path: '/import/glam-pricelist',
            methods: [apigw.HttpMethod.POST],
            integration: new integrations.HttpLambdaIntegration('GlamPricelistImportInt', catalog.glamPricelistImportFunc),
        });
        // CAT-IMAGES-1 (slice § 7 CIM-A1-1): the image copy, one bounded batch per request, served by the SAME function
        // (it dispatches on routeKey). Route + integration + invoke permission here, like the import. `catalog:write`.
        this.httpApi.addRoutes({
            path: '/import/glam-pricelist/images',
            methods: [apigw.HttpMethod.POST],
            integration: new integrations.HttpLambdaIntegration('GlamPricelistImagesInt', catalog.glamPricelistImportFunc),
        });
        // MIGRATION-UPLOAD-1: the PUT link for a migration file in the PRIVATE bucket (function in CatalogApi, route +
        // integration here like its siblings). The admin Migration page uploads the export there, not to /assets.
        this.httpApi.addRoutes({
            path: '/import/upload-url',
            methods: [apigw.HttpMethod.POST],
            integration: new integrations.HttpLambdaIntegration('MigrationUploadUrlInt', catalog.migrationUploadUrlFunc),
        });

        // --- TENANTS ---
        const createTenantFunc = new nodejs.NodejsFunction(this, 'CreateTenantFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/tenant/create.ts'),
            handler: 'handler',
        });
        props.table.grantWriteData(createTenantFunc);
        props.revalidationSecret.grantRead(createTenantFunc);  // BULK-PURGE-FOOTER-1: stored-page purge (revalidate.ts)

        const listTenantFunc = new nodejs.NodejsFunction(this, 'ListTenantFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/tenant/list.ts'),
            handler: 'handler',
        });
        props.table.grantReadData(listTenantFunc);

        this.httpApi.addRoutes({
            path: '/tenants',
            methods: [apigw.HttpMethod.POST],
            integration: new integrations.HttpLambdaIntegration('CreateTenantInt', createTenantFunc),
        });
        this.httpApi.addRoutes({
            path: '/tenants',
            methods: [apigw.HttpMethod.GET],
            integration: new integrations.HttpLambdaIntegration('ListTenantInt', listTenantFunc),
        });

        // --- ASSETS ---
        const createAssetFunc = new nodejs.NodejsFunction(this, 'CreateAssetFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/assets/create.ts'),
            handler: 'handler',
            environment: {
                ...nodeProps.environment,
                UPLOADS_BUCKET: props.uploadsBucket.bucketName,
                UPLOADS_CDN_URL: props.uploadsCdnUrl,
            }
        });
        props.table.grantWriteData(createAssetFunc);
        props.uploadsBucket.grantPut(createAssetFunc);

        const listAssetFunc = new nodejs.NodejsFunction(this, 'ListAssetFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/assets/list.ts'),
            handler: 'handler',
        });
        props.table.grantReadData(listAssetFunc);

        this.httpApi.addRoutes({
            path: '/assets',
            methods: [apigw.HttpMethod.POST],
            integration: new integrations.HttpLambdaIntegration('CreateAssetInt', createAssetFunc),
        });
        this.httpApi.addRoutes({
            path: '/assets',
            methods: [apigw.HttpMethod.GET],
            integration: new integrations.HttpLambdaIntegration('ListAssetInt', listAssetFunc),
        });

        // --- AUDIT ---
        const listAuditFunc = new nodejs.NodejsFunction(this, 'ListAuditFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/audit/list.ts'),
            handler: 'handler',
        });
        props.table.grantReadData(listAuditFunc);

        // --- CONTENT GRAPH ---
        // Ensure this uses nodeProps with the 1024MB RAM
        const graphFunc = new nodejs.NodejsFunction(this, 'ContentGraphFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/audit/graph.ts'),
            handler: 'handler',
        });
        props.table.grantReadData(graphFunc);

        this.httpApi.addRoutes({
            path: '/audit',
            methods: [apigw.HttpMethod.GET],
            integration: new integrations.HttpLambdaIntegration('ListAuditInt', listAuditFunc),
        });
        this.httpApi.addRoutes({
            path: '/audit/graph',
            methods: [apigw.HttpMethod.GET],
            integration: new integrations.HttpLambdaIntegration('ContentGraphInt', graphFunc),
        });

        // --- RESOURCES ---
        const resourceEnv = {
            TABLE_NAME: props.table.tableName,
            PRIVATE_BUCKET: props.privateBucket.bucketName,
        };

        const createResourceFunc = new nodejs.NodejsFunction(this, 'CreateResourceFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/resources/presign.ts'),
            handler: 'uploadHandler',
            environment: resourceEnv,
        });
        props.privateBucket.grantPut(createResourceFunc);
        props.table.grantWriteData(createResourceFunc);

        const getResourceFunc = new nodejs.NodejsFunction(this, 'GetResourceFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/resources/presign.ts'),
            handler: 'downloadHandler',
            environment: resourceEnv,
        });
        props.privateBucket.grantRead(getResourceFunc);
        props.table.grantReadData(getResourceFunc);
        // Only download checks purchase. Upload shares the entry file, not the entitlement.
        getResourceFunc.addEnvironment('COMMERCE_TABLE_NAME', props.commerceTable.tableName);
        props.commerceTable.grantReadData(getResourceFunc);

        const listResourcesFunc = new nodejs.NodejsFunction(this, 'ListResourcesFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/resources/list.ts'),
            handler: 'handler',
        });
        props.table.grantReadData(listResourcesFunc);

        this.httpApi.addRoutes({
            path: '/resources/list',
            methods: [apigw.HttpMethod.GET],
            integration: new integrations.HttpLambdaIntegration('ListResourcesInt', listResourcesFunc),
        });
        this.httpApi.addRoutes({
            path: '/resources/upload',
            methods: [apigw.HttpMethod.POST],
            integration: new integrations.HttpLambdaIntegration('UploadResourceInt', createResourceFunc),
        });
        this.httpApi.addRoutes({
            path: '/resources/{id}/download',
            methods: [apigw.HttpMethod.GET],
            integration: new integrations.HttpLambdaIntegration('DownloadResourceInt', getResourceFunc),
        });

        // --- LEADS ---
        const createLeadFunc = new nodejs.NodejsFunction(this, 'CreateLeadFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/leads/create.ts'),
            handler: 'handler',
            environment: {
                TABLE_NAME: props.table.tableName,
                PRIVATE_BUCKET: props.privateBucket.bucketName,
                ...(props.recaptchaSecretKey ? { RECAPTCHA_SECRET_KEY: props.recaptchaSecretKey } : {}),
            }
        });
        props.table.grantWriteData(createLeadFunc);
        props.table.grantReadData(createLeadFunc);
        props.privateBucket.grantRead(createLeadFunc);

        const listLeadsFunc = new nodejs.NodejsFunction(this, 'ListLeadsFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/leads/list.ts'),
            handler: 'handler',
        });
        props.table.grantReadData(listLeadsFunc);

        this.httpApi.addRoutes({
            path: '/leads',
            methods: [apigw.HttpMethod.POST],
            integration: new integrations.HttpLambdaIntegration('CreateLeadInt', createLeadFunc),
        });
        this.httpApi.addRoutes({
            path: '/leads',
            methods: [apigw.HttpMethod.GET],
            integration: new integrations.HttpLambdaIntegration('ListLeadsInt', listLeadsFunc),
        });

        const deleteLeadFunc = new nodejs.NodejsFunction(this, 'DeleteLeadFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/leads/delete.ts'),
            handler: 'handler',
        });
        props.table.grantWriteData(deleteLeadFunc);
        this.httpApi.addRoutes({
            path: '/leads/{email}',
            methods: [apigw.HttpMethod.DELETE],
            integration: new integrations.HttpLambdaIntegration('DeleteLeadInt', deleteLeadFunc),
        });

        // --- COMMENTS ---
        const listCommentsFunc = new nodejs.NodejsFunction(this, 'ListCommentsFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/comments/list.ts'),
            handler: 'handler',
        });
        props.table.grantReadData(listCommentsFunc);

        const createCommentFunc = new nodejs.NodejsFunction(this, 'CreateCommentFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/comments/create.ts'),
            handler: 'handler',
        });
        props.table.grantWriteData(createCommentFunc);

        const moderateCommentFunc = new nodejs.NodejsFunction(this, 'ModerateCommentFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/comments/moderate.ts'),
            handler: 'handler',
        });
        props.table.grantReadWriteData(moderateCommentFunc);

        this.httpApi.addRoutes({
            path: '/comments',
            methods: [apigw.HttpMethod.GET],
            integration: new integrations.HttpLambdaIntegration('ListCommentsInt', listCommentsFunc),
        });
        this.httpApi.addRoutes({
            path: '/comments',
            methods: [apigw.HttpMethod.POST],
            integration: new integrations.HttpLambdaIntegration('CreateCommentInt', createCommentFunc),
        });
        this.httpApi.addRoutes({
            path: '/comments',
            methods: [apigw.HttpMethod.PUT],
            integration: new integrations.HttpLambdaIntegration('ModerateCommentInt', moderateCommentFunc),
        });

        // --- PRODUCTS (routes only; functions live in CatalogApi) ---
        // Admin product CRUD functions moved to the CatalogApi NestedStack (INFRA-SPLIT-1 v2). The
        // PUBLIC product routes (GET /public/products*) are UNRELATED — they live in the Commerce
        // NestedStack and are out of scope.
        this.httpApi.addRoutes({
            path: '/products',
            methods: [apigw.HttpMethod.POST],
            integration: new integrations.HttpLambdaIntegration('CreateProductInt', catalog.createProductFunc),
        });
        this.httpApi.addRoutes({
            path: '/products',
            methods: [apigw.HttpMethod.GET],
            integration: new integrations.HttpLambdaIntegration('ListProductsInt', catalog.listProductsFunc),
        });
        this.httpApi.addRoutes({
            path: '/products/{id}',
            methods: [apigw.HttpMethod.GET],
            integration: new integrations.HttpLambdaIntegration('GetProductInt', catalog.getProductFunc),
        });
        this.httpApi.addRoutes({
            path: '/products/{id}',
            methods: [apigw.HttpMethod.PUT],
            integration: new integrations.HttpLambdaIntegration('UpdateProductInt', catalog.updateProductFunc),
        });
        this.httpApi.addRoutes({
            path: '/products/{id}',
            methods: [apigw.HttpMethod.DELETE],
            integration: new integrations.HttpLambdaIntegration('DeleteProductInt', catalog.deleteProductFunc),
        });

        // --- USERS ---
        const listUsersFunc = new nodejs.NodejsFunction(this, 'ListUsersFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/users/list.ts'),
            handler: 'handler',
            environment: {
                ...nodeProps.environment,
                USER_POOL_ID: props.userPoolId,
            }
        });
        listUsersFunc.addToRolePolicy(new iam.PolicyStatement({
            actions: ['cognito-idp:ListUsers'],
            resources: [`arn:aws:cognito-idp:${cdk.Stack.of(this).region}:${cdk.Stack.of(this).account}:userpool/${props.userPoolId}`],
        }));

        const inviteUserFunc = new nodejs.NodejsFunction(this, 'InviteUserFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/users/invite.ts'),
            handler: 'handler',
            environment: {
                ...nodeProps.environment,
                USER_POOL_ID: props.userPoolId,
                SES_FROM_EMAIL: props.sesEmail,
            }
        });
        inviteUserFunc.addToRolePolicy(new iam.PolicyStatement({
            actions: ['cognito-idp:AdminCreateUser'],
            resources: [`arn:aws:cognito-idp:${cdk.Stack.of(this).region}:${cdk.Stack.of(this).account}:userpool/${props.userPoolId}`],
        }));
        inviteUserFunc.addToRolePolicy(new iam.PolicyStatement({
            actions: ['ses:SendEmail', 'ses:SendRawEmail'],
            resources: [sesIdentityArn],
        }));

        this.httpApi.addRoutes({
            path: '/users',
            methods: [apigw.HttpMethod.GET],
            integration: new integrations.HttpLambdaIntegration('ListUsersInt', listUsersFunc),
        });
        this.httpApi.addRoutes({
            path: '/users',
            methods: [apigw.HttpMethod.POST],
            integration: new integrations.HttpLambdaIntegration('InviteUserInt', inviteUserFunc),
        });

        // Update User (Role + Scope)
        const updateUserFunc = new nodejs.NodejsFunction(this, 'UpdateUserFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/users/update.ts'),
            handler: 'handler',
            environment: {
                ...nodeProps.environment,
                USER_POOL_ID: props.userPoolId,
            }
        });
        updateUserFunc.addToRolePolicy(new iam.PolicyStatement({
            actions: ['cognito-idp:AdminUpdateUserAttributes', 'cognito-idp:AdminGetUser'],
            resources: [`arn:aws:cognito-idp:${cdk.Stack.of(this).region}:${cdk.Stack.of(this).account}:userpool/${props.userPoolId}`],
        }));

        // Toggle User Status (Enable/Disable)
        const toggleUserStatusFunc = new nodejs.NodejsFunction(this, 'ToggleUserStatusFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/users/toggle-status.ts'),
            handler: 'handler',
            environment: {
                ...nodeProps.environment,
                USER_POOL_ID: props.userPoolId,
            }
        });
        toggleUserStatusFunc.addToRolePolicy(new iam.PolicyStatement({
            actions: ['cognito-idp:AdminDisableUser', 'cognito-idp:AdminEnableUser', 'cognito-idp:AdminGetUser'],
            resources: [`arn:aws:cognito-idp:${cdk.Stack.of(this).region}:${cdk.Stack.of(this).account}:userpool/${props.userPoolId}`],
        }));

        // Delete User
        const deleteUserFunc = new nodejs.NodejsFunction(this, 'DeleteUserFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/users/delete.ts'),
            handler: 'handler',
            environment: {
                ...nodeProps.environment,
                USER_POOL_ID: props.userPoolId,
            }
        });
        deleteUserFunc.addToRolePolicy(new iam.PolicyStatement({
            actions: ['cognito-idp:AdminDeleteUser', 'cognito-idp:AdminGetUser'],
            resources: [`arn:aws:cognito-idp:${cdk.Stack.of(this).region}:${cdk.Stack.of(this).account}:userpool/${props.userPoolId}`],
        }));

        this.httpApi.addRoutes({
            path: '/users/{username}',
            methods: [apigw.HttpMethod.PUT],
            integration: new integrations.HttpLambdaIntegration('UpdateUserInt', updateUserFunc),
        });
        this.httpApi.addRoutes({
            path: '/users/{username}',
            methods: [apigw.HttpMethod.DELETE],
            integration: new integrations.HttpLambdaIntegration('DeleteUserInt', deleteUserFunc),
        });
        this.httpApi.addRoutes({
            path: '/users/{username}/status',
            methods: [apigw.HttpMethod.PUT],
            integration: new integrations.HttpLambdaIntegration('ToggleUserStatusInt', toggleUserStatusFunc),
        });

        // --- SERVICE KEYS (SERVICE-ACCOUNT-1) — tenant-bound `amx_sk_` keys; TENANT_ADMIN / GLOBAL_ADMIN only ---
        // PutEvents (audit) comes from the stack-wide grant at the end of this constructor.
        const listServiceKeysFunc = new nodejs.NodejsFunction(this, 'ListServiceKeysFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/service-keys/list.ts'),
            handler: 'handler',
        });
        props.table.grantReadData(listServiceKeysFunc);

        const createServiceKeyFunc = new nodejs.NodejsFunction(this, 'CreateServiceKeyFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/service-keys/create.ts'),
            handler: 'handler',
        });
        props.table.grantReadWriteData(createServiceKeyFunc);

        const revokeServiceKeyFunc = new nodejs.NodejsFunction(this, 'RevokeServiceKeyFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/service-keys/revoke.ts'),
            handler: 'handler',
        });
        props.table.grantReadWriteData(revokeServiceKeyFunc);

        this.httpApi.addRoutes({
            path: '/service-keys',
            methods: [apigw.HttpMethod.GET],
            integration: new integrations.HttpLambdaIntegration('ListServiceKeysInt', listServiceKeysFunc),
        });
        this.httpApi.addRoutes({
            path: '/service-keys',
            methods: [apigw.HttpMethod.POST],
            integration: new integrations.HttpLambdaIntegration('CreateServiceKeyInt', createServiceKeyFunc),
        });
        this.httpApi.addRoutes({
            path: '/service-keys/{id}/revoke',
            methods: [apigw.HttpMethod.POST],
            integration: new integrations.HttpLambdaIntegration('RevokeServiceKeyInt', revokeServiceKeyFunc),
        });

        // --- WEBHOOKS ---
        const paddleFunc = new nodejs.NodejsFunction(this, 'PaddleWebhookFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/webhooks/paddle.ts'),
            handler: 'handler',
            environment: {
                SES_FROM_EMAIL: props.sesEmail,
                PRIVATE_BUCKET: props.privateBucket.bucketName
            }
        });
        props.privateBucket.grantRead(paddleFunc);
        props.table.grantReadData(paddleFunc);
        paddleFunc.addToRolePolicy(new iam.PolicyStatement({
            actions: ['ses:SendEmail', 'ses:SendRawEmail'],
            resources: [sesIdentityArn],
        }));

        this.httpApi.addRoutes({
            path: '/webhooks/paddle',
            methods: [apigw.HttpMethod.POST],
            integration: new integrations.HttpLambdaIntegration('PaddleInt', paddleFunc),
        });

        // --- SIGNALS ---
        const createSignalFunc = new nodejs.NodejsFunction(this, 'CreateSignalFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/signals/create.ts'),
            handler: 'handler',
        });
        props.table.grantReadWriteData(createSignalFunc);

        const listSignalFunc = new nodejs.NodejsFunction(this, 'ListSignalFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/signals/list.ts'),
            handler: 'handler',
        });
        props.table.grantReadData(listSignalFunc);

        const updateSignalFunc = new nodejs.NodejsFunction(this, 'UpdateSignalFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/signals/update.ts'),
            handler: 'handler',
        });
        props.table.grantReadWriteData(updateSignalFunc);

        this.httpApi.addRoutes({
            path: '/signals',
            methods: [apigw.HttpMethod.POST],
            integration: new integrations.HttpLambdaIntegration('CreateSignalInt', createSignalFunc),
        });
        this.httpApi.addRoutes({
            path: '/signals',
            methods: [apigw.HttpMethod.GET],
            integration: new integrations.HttpLambdaIntegration('ListSignalInt', listSignalFunc),
        });
        this.httpApi.addRoutes({
            path: '/signals/{id}',
            methods: [apigw.HttpMethod.PUT],
            integration: new integrations.HttpLambdaIntegration('UpdateSignalInt', updateSignalFunc),
        });

        // --- RESEARCH ---
        const researchSearchFunc = new nodejs.NodejsFunction(this, 'ResearchSearchFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/research/search.ts'),
            handler: 'handler',
        });
        props.table.grantReadData(researchSearchFunc);

        this.httpApi.addRoutes({
            path: '/research/search',
            methods: [apigw.HttpMethod.POST],
            integration: new integrations.HttpLambdaIntegration('ResearchSearchInt', researchSearchFunc),
        });

        // --- THEMES ---
        const createThemeFunc = new nodejs.NodejsFunction(this, 'CreateThemeFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/themes/manage.ts'),
            handler: 'createHandler',
        });
        props.table.grantWriteData(createThemeFunc);

        const listThemesFunc = new nodejs.NodejsFunction(this, 'ListThemesFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/themes/manage.ts'),
            handler: 'listHandler',
        });
        props.table.grantReadData(listThemesFunc);

        const deleteThemeFunc = new nodejs.NodejsFunction(this, 'DeleteThemeFunc', {
            ...nodeProps,
            entry: path.join(__dirname, '../../backend/src/themes/manage.ts'),
            handler: 'deleteHandler',
        });
        props.table.grantWriteData(deleteThemeFunc);

        this.httpApi.addRoutes({
            path: '/themes',
            methods: [apigw.HttpMethod.POST],
            integration: new integrations.HttpLambdaIntegration('CreateThemeInt', createThemeFunc),
        });
        this.httpApi.addRoutes({
            path: '/themes',
            methods: [apigw.HttpMethod.GET],
            integration: new integrations.HttpLambdaIntegration('ListThemeInt', listThemesFunc),
        });
        this.httpApi.addRoutes({
            path: '/themes/{id}',
            methods: [apigw.HttpMethod.DELETE],
            integration: new integrations.HttpLambdaIntegration('DeleteThemeInt', deleteThemeFunc),
        });

        // Grant EventBus Permissions to ALL Lambdas
        this.node.children.forEach(child => {
            if (child instanceof nodejs.NodejsFunction) {
                props.eventBus.grantPutEventsTo(child);
            }
        });

        new cdk.CfnOutput(this, 'ApiUrl', { value: this.httpApi.url || '' });
    }
}
