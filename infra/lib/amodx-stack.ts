import * as cdk from 'aws-cdk-lib';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import { Construct } from 'constructs';
import { AmodxDatabase } from './database';
import { AmodxAuth } from './auth';
import { AmodxApi } from './api';
import { CatalogApi } from './api-catalog';
import { CommerceApi } from './api-commerce';
import { EngagementApi } from './api-engagement';
import { SchedulingApi } from './api-scheduling';
import { AdminHosting } from './admin-hosting';
import { RendererHosting } from './renderer-hosting';
import { AmodxUploads } from './uploads';
import { AmodxDomains } from './domains';
import * as route53 from 'aws-cdk-lib/aws-route53';
import * as targets from 'aws-cdk-lib/aws-route53-targets';
import * as apigw from 'aws-cdk-lib/aws-apigatewayv2';
import * as acm from 'aws-cdk-lib/aws-certificatemanager';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as nodejs from 'aws-cdk-lib/aws-lambda-nodejs';
import * as integrations from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as events from 'aws-cdk-lib/aws-events';
import * as eventTargets from 'aws-cdk-lib/aws-events-targets';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import { AmodxEvents } from './events';
import * as path from "node:path";

interface AmodxStackProps extends cdk.StackProps {
  stage: string;
  config: {
    domains: {
      root?: string; // Optional now
      tenants?: string[];
      globalCertArn?: string;
      cloudFrontUrl?: string; // Phase 6.2: Add after first deploy for CORS (previews)
    };
    [key: string]: any;
  };
}

export class AmodxStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props: AmodxStackProps) {
    super(scope, id, props);

    // Optional: Add a tag to all resources so you can find costs easily in AWS Console
    cdk.Tags.of(this).add('Stage', props.stage);
    cdk.Tags.of(this).add('Project', 'AMODX');

    // Helper to suffix names: "AmodxBus" -> "AmodxBus-staging"
    const suffix = props.stage === 'prod' ? '' : `-${props.stage}`;

    // CACHE-9 (event-driven fast lane): the DEBOUNCE flush function's name, computed ONCE here as
    // the single source of truth. It is an EXPLICIT physical name (not a CDK token) precisely so
    // the ordinary content-mutating Lambdas — which live in the CatalogApi / CommerceApi
    // NESTED stacks created BEFORE this function — can be granted `lambda:InvokeFunction` on it and
    // receive it as an env var WITHOUT a cross-stack reference to the `debounceFlushFunc` construct.
    // A token reference would be a nested→parent edge, and the parent already references those
    // nested stacks (for its route integrations) → a mutual stack dependency, which CloudFormation
    // rejects. A deterministic string sidesteps the cycle entirely (packet-authorised fallback).
    const debounceFlushFunctionName = `amodx-debounce-flush${suffix}`;

    const rootDomain = props.config.domains.root;
    const tenantDomains = props.config.domains.tenants || [];
    const globalCertArn = props.config.domains.globalCertArn;
    const corsCloudFrontUrl = props.config.domains.cloudFrontUrl; // Phase 6.2: For CORS (previews)

    // 0. DOMAINS STRATEGY
    let globalCertificate: acm.ICertificate | undefined;
    let regionalCertificate: acm.ICertificate | undefined;
    let domains: AmodxDomains | undefined;

    // A. Handle Root Domain (The Agency Domain)
    if (rootDomain) {
      domains = new AmodxDomains(this, 'Domains', {
        domainName: rootDomain,
      });
      // API Gateway uses Regional Cert (eu-central-1)
      regionalCertificate = domains.regionalCertificate;
    }

    // B. Handle Global Cert (CloudFront)
    // This covers Root (if exists) AND Tenants
    if (globalCertArn) {
      // Use the Massive Cert managed by script
      globalCertificate = acm.Certificate.fromCertificateArn(this, 'GlobalCert', globalCertArn);
    } else if (domains) {
      // Fallback: Use internal cert (Only covers root + wildcard)
      globalCertificate = domains.globalCertificate;
    }

    // C. Compile Domain List for CloudFront
    const allDomains: string[] = [];
    if (rootDomain) {
      allDomains.push(rootDomain, `*.${rootDomain}`);
    }
    // Only add tenants if we have a valid cert that (presumably) covers them
    if (globalCertArn && tenantDomains.length > 0) {
      allDomains.push(...tenantDomains);
    }

    // ... (Secrets, Uploads, DB, Auth) ... (Keep existing code)
    // A. Master API Key (For MCP/Robots)
    const masterKeySecret = new secretsmanager.Secret(this, 'AmodxMasterKey', {
      description: 'Master API Key for AMODX MCP Tools',
      generateSecretString: {
        secretStringTemplate: JSON.stringify({}),
        generateStringKey: 'apiKey',
        excludePunctuation: true,
        includeSpace: false,
      },
    });

    // B. NextAuth Secret (For Cookie Signing) - NEW PRODUCTION RESOURCE
    const nextAuthSecret = new secretsmanager.Secret(this, 'NextAuthSecret', {
      description: 'Signing key for NextAuth.js sessions',
      generateSecretString: {
        passwordLength: 32,
        excludePunctuation: true,
      }
    });

    // C. Renderer API Key (Phase 2.1: Restricted key for renderer proxy routes)
    const rendererKeySecret = new secretsmanager.Secret(this, 'RendererApiKey', {
      description: 'Restricted API key for renderer Lambda (comments, customer profile, contact/leads/consent proxies)',
      generateSecretString: {
        secretStringTemplate: JSON.stringify({}),
        generateStringKey: 'apiKey',
        excludePunctuation: true,
        includeSpace: false,
      },
    });

    // D. Revalidation Secret (Phase 2.5: Secures cache purge endpoint)
    const revalidationSecret = new secretsmanager.Secret(this, 'RevalidationSecret', {
      description: 'Secret token for renderer cache revalidation endpoint',
      generateSecretString: {
        passwordLength: 64,
        excludePunctuation: true,
      },
    });

    // E. Origin Verify Secret (Phase 6.1: Prove requests came through CloudFront)
    const originVerifySecret = new secretsmanager.Secret(this, 'OriginVerifySecret', {
      description: 'Secret injected by CloudFront, verified by Lambda to block direct access',
      generateSecretString: {
        passwordLength: 32,
        excludePunctuation: true,
      },
    });

    // F. reCAPTCHA v3 deployment-level keys (stored in SSM Parameter Store)
    // These provide mandatory bot protection for all tenants by default.
    // Tenants can override with their own keys via Settings, but cannot disable.
    // Created by: scripts/setup-recaptcha.sh
    const recaptchaSiteKey = ssm.StringParameter.valueForStringParameter(
        this, '/amodx/recaptcha/site-key'
    );
    // Stored as String (not SecureString) because:
    // 1. CloudFormation blocks SecureString in Lambda env vars
    // 2. reCAPTCHA secret keys are POST'd in plaintext to Google on every verification
    // 3. Not credential-grade — no financial or data access
    const recaptchaSecretKey = ssm.StringParameter.valueForStringParameter(
        this, '/amodx/recaptcha/secret-key'
    );

    // READ CONFIG (Fallback to your verified email for safety)
    const sesEmail = props.config.sesEmail || "contact@bijuterie.software";

    const uploads = new AmodxUploads(this, 'Uploads', { bucketSuffix: suffix });
    const db = new AmodxDatabase(this, 'Database', { tableSuffix: suffix });
    const adminUrl = rootDomain ? `https://admin.${rootDomain}` : undefined;
    const auth = new AmodxAuth(this, 'Auth', {
      nameSuffix: suffix,
      sesEmail: sesEmail,
      sesRegion: this.region,
      adminUrl: adminUrl,
    });

    // 2. API Domain Setup (Only if Root Domain exists)
    let apiDomain: apigw.DomainName | undefined;
    if (domains && regionalCertificate && rootDomain) {
      apiDomain = new apigw.DomainName(this, 'ApiDomain', {
        domainName: `api.${rootDomain}`,
        certificate: regionalCertificate,
      });
    }

    // 1. Audit Worker (Consumer)
    // We define this here because the EventBus needs to point to it
    const auditWorker = new nodejs.NodejsFunction(this, 'AuditWorker', {
      runtime: lambda.Runtime.NODEJS_22_X,
      entry: path.join(__dirname, '../../backend/src/audit/worker.ts'),
      handler: 'handler',
      environment: { TABLE_NAME: db.table.tableName },
      bundling: { minify: true, sourceMap: true },
      deadLetterQueueEnabled: true // CDK creates the SQS queue automatically to prevent losing logs
    });
    db.table.grantWriteData(auditWorker);

    // 2. Events Infra (The Bus)
    const amodxEvents = new AmodxEvents(this, 'Events', {
      auditFunction: auditWorker,
      busName: `AmodxSystemBus${suffix}`
    });

    // 3. API Layer
    // Phase 4: Renderer URL for cache revalidation
    // Use the root domain if available, otherwise the CloudFront distribution domain
    const rendererBaseUrl = rootDomain ? `https://${rootDomain}` : undefined;

    // 3a. Catalog API (NestedStack — content/products/import FUNCTIONS ONLY; INFRA-SPLIT-1 v2).
    // Instantiated HERE in the composition root — the one place that owns every nested stack, next
    // to CommerceApi/EngagementApi below — and BEFORE AmodxApi, because AmodxApi keeps the catalog
    // ROUTES and wires their integrations to these functions (`catalog.*`). It moves only the heavy
    // Function/Role/Policy resources out of the parent template to relieve CFN's 500-resource
    // ceiling; the Routes/Integrations/Permissions stay in AmodxApi with UNCHANGED keys (the v2
    // fix for the v1 route-key collision). Unlike CommerceApi/EngagementApi it takes NO httpApiId /
    // authorizerFuncArn — it creates no routes — so the parent→nested reference direction here is
    // "nested exports fn refs, parent consumes them for its route integrations." See api-catalog.ts.
    const catalogApi = new CatalogApi(this, 'CatalogApi', {
      table: db.table,
      eventBus: amodxEvents.bus,
      revalidationSecret: revalidationSecret,
      rendererUrl: rendererBaseUrl,
      uploadsBucket: uploads.bucket,
      uploadsCdnUrl: `https://${uploads.distribution.distributionDomainName}`,
      privateBucket: uploads.privateBucket,
      // CACHE-9: name (not construct) so content/product mutation handlers can async-invoke the
      // flusher without a nested→parent cycle. See `debounceFlushFunctionName` above.
      debounceFlushFunctionName,
    });

    const api = new AmodxApi(this, 'Api', {
      catalog: catalogApi,
      table: db.table,
      commerceTable: db.commerceTable,
      userPoolId: auth.adminPool.userPoolId,
      userPoolClientId: auth.adminClient.userPoolClientId,
      masterKeySecret: masterKeySecret,
      rendererKeySecret: rendererKeySecret, // Phase 2.1: Restricted key for renderer proxy routes
      revalidationSecret: revalidationSecret, // Phase 4: Cache invalidation
      uploadsBucket: uploads.bucket,
      privateBucket: uploads.privateBucket,
      uploadsCdnUrl: `https://${uploads.distribution.distributionDomainName}`,
      eventBus: amodxEvents.bus,
      sesEmail: sesEmail,
      adminDomain: rootDomain ? `admin.${rootDomain}` : undefined,
      tenantDomains: tenantDomains, // Phase 6.2: For CORS
      additionalCorsOrigins: corsCloudFrontUrl ? [corsCloudFrontUrl] : undefined, // Phase 6.2: CloudFront URL for previews
      rendererUrl: rendererBaseUrl, // Phase 4: For cache revalidation
      recaptchaSecretKey, // Deployment-level reCAPTCHA (mandatory bot protection)
      publicPoolId: auth.publicPool.userPoolId, // Public Cognito pool for customer auth
      publicPoolClientId: auth.publicClient.userPoolClientId,
    });

    if (apiDomain && domains) {
      new apigw.ApiMapping(this, 'ApiMapping', {
        api: api.httpApi,
        domainName: apiDomain,
      });
      new route53.ARecord(this, 'ApiRecord', {
        zone: domains.zone,
        recordName: 'api',
        target: route53.RecordTarget.fromAlias(new targets.ApiGatewayv2DomainProperties(apiDomain.regionalDomainName, apiDomain.regionalHostedZoneId)),
      });
    }

    // CMRC-2B (docs/slices/cmrc-2b.md): the commerce write freeze list, a deploy-time input: CDK context
    // `-c commerceWriteFreezeTenants=<ids>` (`infra/deploy.sh` sets it from the operator's COMMERCE_WRITE_FREEZE_TENANTS).
    // Absent = empty = no tenant frozen. A value that is not text (e.g. a list in cdk.json) stops the synth.
    const freezeInput: unknown = this.node.tryGetContext('commerceWriteFreezeTenants');
    if (freezeInput !== undefined && typeof freezeInput !== 'string') {
      throw new Error(`context commerceWriteFreezeTenants must be a comma-separated text, got ${typeof freezeInput}`);
    }
    const commerceWriteFreezeTenants = freezeInput ?? '';

    // 3b. Commerce API (NestedStack — categories, orders, customers, delivery, coupons, reviews, woo import)
    const commerceApi = new CommerceApi(this, 'CommerceApi', {
      httpApiId: api.httpApi.apiId,
      authorizerFuncArn: api.authorizerFuncArn,
      table: db.table,
      commerceTable: db.commerceTable,
      eventBus: amodxEvents.bus,
      sesEmail: sesEmail,
      uploadsBucketName: uploads.bucket.bucketName,
      uploadsCdnUrl: `https://${uploads.distribution.distributionDomainName}`,
      uploadsBucket: uploads.bucket,
      // Cache revalidation for product/category updates
      revalidationSecret: revalidationSecret,
      rendererUrl: rendererBaseUrl,
      recaptchaSecretKey, // Deployment-level reCAPTCHA
      // CACHE-9: categories update/delete async-invoke the flusher. Deterministic name, no cycle.
      debounceFlushFunctionName,
      commerceWriteFreezeTenants,
    });

    // rev-2a (REV2A-INFRA-SURFACE): the review moderation handler's `action: "approve-image"` path
    // promotes the staged ORIGINAL from the PRIVATE quarantine to the public bucket (moderation-only
    // pipeline, D-REV-4 SUPERSEDED — no byte-screened derivative). Its
    // least-privilege PRIVATE read is scoped to the `review-staging/` quarantine prefix and wired
    // HERE, in the composition root, directly against the existing function CommerceApi exposes —
    // rather than through a nested-stack `privateBucket` prop. Grant on an existing bucket to the
    // existing function: the exact authorized rev-2a infra surface, no new deployable unit.
    // LEAST-PRIVILEGE (review-2 blocking finding): promotion reads the staged original from the
    // quarantine — a HeadObject for its declared type + the CopyObject source, both `s3:GetObject` —
    // so the handler needs ONLY `s3:GetObject`, and ONLY under the quarantine prefix. `grantRead` was
    // refused: it also confers bucket-wide `s3:List*` / `s3:GetBucket*`,
    // widening this handler to enumerate the whole private bucket (product PDFs, zips). One action,
    // prefix-scoped. Pinned by infra/test/amodx-stack.test.ts (rev2a-iam).
    commerceApi.updateReviewFunc.addToRolePolicy(new iam.PolicyStatement({
      actions: ['s3:GetObject'],
      resources: [`${uploads.privateBucket.bucketArn}/review-staging/*`],
    }));
    commerceApi.updateReviewFunc.addEnvironment('PRIVATE_BUCKET', uploads.privateBucket.bucketName);

    // 3c. Engagement API (NestedStack — popups, forms)
    const engagementApi = new EngagementApi(this, 'EngagementApi', {
      httpApiId: api.httpApi.apiId,
      authorizerFuncArn: api.authorizerFuncArn,
      table: db.table,
      eventBus: amodxEvents.bus,
      sesEmail: sesEmail,
      recaptchaSecretKey, // Deployment-level reCAPTCHA
      // BULK-PURGE-FOOTER-1 (ruling BPF1-ENGAGEMENT-INFRA = A): popups/forms purge the tenant's stored pages.
      revalidationSecret: revalidationSecret,
      rendererUrl: rendererBaseUrl,
    });

    // 4. Renderer Layer
    // Phase 2.3: Use restricted rendererKeySecret (not masterKeySecret)
    const renderer = new RendererHosting(this, 'RendererHosting', {
      table: db.table,
      apiUrl: api.httpApi.url!,
      rendererKeySecret: rendererKeySecret,
      revalidationSecret: revalidationSecret, // Phase 2.5: Secures cache purge
      nextAuthSecret: nextAuthSecret,
      originVerifySecret: originVerifySecret.secretValue.unsafeUnwrap(),  // Phase 6.1: Baked into CF Function
      certificate: globalCertificate,
      domainNames: allDomains.length > 0 ? allDomains : undefined,
      enableCaching: true,  // Phase 4: CloudFront caches pages, respects Cache-Control headers
      recaptchaSiteKey, // Deployment-level reCAPTCHA site key (public, injected into HTML)
    });

    // Wire DNS for Root (Agency) Domain only
    // Tenants manage their own DNS to point to this distribution
    if (domains && rootDomain) {
      const target = route53.RecordTarget.fromAlias(new targets.CloudFrontTarget(renderer.distribution));
      new route53.ARecord(this, 'RendererApexRecord', { zone: domains.zone, target });
      new route53.ARecord(this, 'RendererWildcardRecord', { zone: domains.zone, recordName: '*', target });
    }

    const cloudFrontUrl = `https://${renderer.distribution.distributionDomainName}`;
    const rendererUrl = rootDomain ? `https://${rootDomain}` : cloudFrontUrl;

    // ============================================================
    // 4b. Debounced CloudFront Invalidation
    // ============================================================
    // Mutation handlers write a DynamoDB marker (SYSTEM#CDN_PENDING for the bulk lane,
    // SYSTEM#CDN_FAST_PENDING for the ordinary fast lane). No CloudFront IAM on mutation Lambdas —
    // they only write DDB. The debounce flush Lambda holds CloudFront:CreateInvalidation and drains
    // both markers on a 1-minute EventBridge schedule (looping internally at ~10s resolution while
    // fast-lane work exists; idle-exit otherwise).
    //
    // CACHE-9: the ordinary content-mutating handlers ALSO hold `lambda:InvokeFunction` on THIS
    // function (wired inside CatalogApi/CommerceApi against `debounceFlushFunctionName`) so an edit
    // async-invokes its own drain (~1s), instead of waiting up to one EventBridge tick when the
    // idle-exit flusher is asleep. That is `lambda:InvokeFunction`, NOT CloudFront IAM — the
    // CreateInvalidation blast radius is unchanged (see infra/test § blast radius).
    const distId = renderer.distribution.distributionId;
    const distArn = `arn:aws:cloudfront::${this.account}:distribution/${distId}`;

    const debounceFlushFunc = new nodejs.NodejsFunction(this, 'DebounceFlushFunc', {
        runtime: lambda.Runtime.NODEJS_22_X,
        // CACHE-9: EXPLICIT physical name = the deterministic identifier the nested-stack mutation
        // handlers invoke, with no cross-stack construct reference (cycle-free — see the const's
        // doc above). Trade-off: an explicit name forces a one-time REPLACEMENT of the existing
        // auto-named function on first deploy (harmless — it is a scheduled/async-invoked worker,
        // EventBridge keeps its target current, and the DDB markers it drains are idempotent).
        functionName: debounceFlushFunctionName,
        entry: path.join(__dirname, '../../backend/src/scheduled/debounce-flush.ts'),
        handler: 'handler',
        memorySize: 256,
        timeout: cdk.Duration.minutes(2),  // Max 6 iterations * 10s = 60s, plus overhead
        environment: {
            TABLE_NAME: db.table.tableName,
            RENDERER_DISTRIBUTION_ID: distId,
            DEBOUNCE_WINDOW_MS: '900000', // 15 minutes
        },
        bundling: { minify: true, sourceMap: true, externalModules: ['@aws-sdk/*'] },
    });
    db.table.grantReadWriteData(debounceFlushFunc);
    debounceFlushFunc.addToRolePolicy(new iam.PolicyStatement({
        actions: ['cloudfront:CreateInvalidation'],
        resources: [distArn],
    }));

    // Schedule: every 1 minute (Lambda loops internally at 10s resolution)
    new events.Rule(this, 'DebounceFlushSchedule', {
        schedule: events.Schedule.rate(cdk.Duration.minutes(1)),
        targets: [new eventTargets.LambdaFunction(debounceFlushFunc)],
    });

    // ============================================================
    // 4b-2. System API Routes — Invalidation Status + Manual Flush
    // ============================================================
    // These use api.httpApi directly from the stack (not api.ts)
    // because they need the renderer distribution ID, which isn't
    // available until after the renderer construct is created.
    const systemNodeProps = {
        runtime: lambda.Runtime.NODEJS_22_X,
        environment: {
            TABLE_NAME: db.table.tableName,
            DEBOUNCE_WINDOW_MS: '900000',
        },
        bundling: { minify: true, sourceMap: true, externalModules: ['@aws-sdk/*'] },
        memorySize: 256,
        timeout: cdk.Duration.seconds(10),
    };

    // GET /system/invalidation — status check (polled by admin UI)
    const invalidationStatusFunc = new nodejs.NodejsFunction(this, 'InvalidationStatusFunc', {
        ...systemNodeProps,
        entry: path.join(__dirname, '../../backend/src/system/invalidation.ts'),
        handler: 'statusHandler',
    });
    db.table.grantReadData(invalidationStatusFunc);

    // POST /system/invalidation — "GO LIVE NOW" manual flush
    const invalidationFlushFunc = new nodejs.NodejsFunction(this, 'InvalidationFlushFunc', {
        ...systemNodeProps,
        entry: path.join(__dirname, '../../backend/src/system/invalidation.ts'),
        handler: 'flushHandler',
        environment: {
            ...systemNodeProps.environment,
            RENDERER_DISTRIBUTION_ID: distId,
        },
    });
    db.table.grantReadWriteData(invalidationFlushFunc);
    invalidationFlushFunc.addToRolePolicy(new iam.PolicyStatement({
        actions: ['cloudfront:CreateInvalidation'],
        resources: [distArn],
    }));

    api.httpApi.addRoutes({
        path: '/system/invalidation',
        methods: [apigw.HttpMethod.GET],
        integration: new integrations.HttpLambdaIntegration('InvalidationStatusInt', invalidationStatusFunc),
    });
    api.httpApi.addRoutes({
        path: '/system/invalidation',
        methods: [apigw.HttpMethod.POST],
        integration: new integrations.HttpLambdaIntegration('InvalidationFlushInt', invalidationFlushFunc),
    });

    // ============================================================
    // 4c. Nightly Cache Flush — safety net
    // ============================================================
    // Clears both CloudFront edge cache (/* invalidation) and
    // OpenNext ISR cache in S3 (delete _cache/ prefix).
    // Runs daily at 02:00 UTC via EventBridge scheduled rule.
    const nightlyFlushFunc = new nodejs.NodejsFunction(this, 'NightlyCacheFlushFunc', {
        runtime: lambda.Runtime.NODEJS_22_X,
        entry: path.join(__dirname, '../../backend/src/scheduled/nightly-cache-flush.ts'),
        handler: 'handler',
        memorySize: 256,
        timeout: cdk.Duration.minutes(5),
        environment: {
            TABLE_NAME: db.table.tableName,
            RENDERER_DISTRIBUTION_ID: distId,
            CACHE_BUCKET_NAME: renderer.assetBucket.bucketName,
            CACHE_BUCKET_KEY_PREFIX: '_cache',
        },
        bundling: { minify: true, sourceMap: true, externalModules: ['@aws-sdk/*'] },
    });

    // IAM: DynamoDB read/write for change markers (CDN_LAST_CHANGE, CDN_LAST_NIGHTLY_FLUSH)
    db.table.grantReadWriteData(nightlyFlushFunc);

    // IAM: CloudFront invalidation
    nightlyFlushFunc.addToRolePolicy(new iam.PolicyStatement({
        actions: ['cloudfront:CreateInvalidation'],
        resources: [distArn],
    }));

    // IAM: S3 cache flush (list + delete under _cache/ prefix)
    renderer.assetBucket.grantRead(nightlyFlushFunc);
    renderer.assetBucket.grantDelete(nightlyFlushFunc);

    // Schedule: daily at 02:00 UTC
    new events.Rule(this, 'NightlyCacheFlushSchedule', {
        schedule: events.Schedule.cron({ hour: '2', minute: '0' }),
        targets: [new eventTargets.LambdaFunction(nightlyFlushFunc)],
    });

    // 5. Admin Layer
    const admin = new AdminHosting(this, 'AdminHosting', {
      apiUrl: rootDomain ? `https://api.${rootDomain}/` : api.httpApi.url!,
      userPoolId: auth.adminPool.userPoolId,
      userPoolClientId: auth.adminClient.userPoolClientId,
      region: this.region,
      rendererUrl: cloudFrontUrl,
      certificate: globalCertificate,
      domainName: rootDomain ? `admin.${rootDomain}` : undefined,
    });

    if (domains && rootDomain) {
      new route53.ARecord(this, 'AdminRecord', {
        zone: domains.zone,
        recordName: 'admin',
        target: route53.RecordTarget.fromAlias(new targets.CloudFrontTarget(admin.distribution)),
      });
    }

    // 5b. Scheduling API (NestedStack — docs/slices/sched-1.md § 10.3, § 11.2, § 17; SCHED-1D1: the admin routes).
    // Constructed after the renderer (its CloudFront origin is the link base of a tenant without a domain, § 8.2) and
    // after AdminHosting (§ 11.2: `sched-1g` passes the admin URL to the reminder job from here). Parent → nested
    // references only, as CommerceApi/EngagementApi: no cycle. The scheduling table is granted to this stack's
    // functions only; the renderer's role has no statement on it (I4).
    new SchedulingApi(this, 'SchedulingApi', {
      httpApiId: api.httpApi.apiId,
      authorizerFuncArn: api.authorizerFuncArn,
      table: db.table,
      schedulingTable: db.schedulingTable,
      eventBus: amodxEvents.bus,
      sesEmail: sesEmail,
      rendererCloudFrontOrigin: cloudFrontUrl,
      recaptchaSecretKey, // Deployment-level reCAPTCHA for the visitor hold (sched-1.md § 9.1, row I3) — as CommerceApi
      // § 11.2 / row G16 (SCHED-1G1, ruling SCHED-1G1-ADMIN-URL-LINE = A): the AdminUrl output's expression (below), for the
      // weekly mail's planner link. Not the `adminUrl` variable above (it is undefined without a root domain).
      adminUrl: rootDomain ? `https://admin.${rootDomain}` : `https://${admin.distribution.distributionDomainName}`,
    });


    // ============================================================
    // 6. CloudWatch Operations Dashboard
    // ============================================================
    // Single-pane-of-glass for site health, API performance,
    // database load, and cache management.
    // Free for first 3 dashboards, $3/month per dashboard after.
    const cw = cloudwatch;
    const dashboard = new cw.Dashboard(this, 'OperationsDashboard', {
        dashboardName: `AMODX-Operations${suffix}`,
        defaultInterval: cdk.Duration.hours(6),
    });

    // --- Row 1: CloudFront (customer-facing layer) ---
    // CloudFront metrics are ONLY in us-east-1 regardless of stack region
    const cfMetric = (metricName: string, stat = 'Average') => new cw.Metric({
        namespace: 'AWS/CloudFront',
        metricName,
        dimensionsMap: { DistributionId: distId, Region: 'Global' },
        region: 'us-east-1',
        statistic: stat,
        period: cdk.Duration.minutes(5),
    });

    dashboard.addWidgets(
        new cw.TextWidget({ markdown: '# Site Health — CloudFront', width: 24, height: 1 }),
    );
    dashboard.addWidgets(
        new cw.GraphWidget({
            title: 'Cache Hit Rate (%)',
            left: [cfMetric('CacheHitRate')],
            width: 6, height: 6,
            leftYAxis: { min: 0, max: 100 },
        }),
        new cw.GraphWidget({
            title: 'Requests',
            left: [cfMetric('Requests', 'Sum')],
            width: 6, height: 6,
        }),
        new cw.GraphWidget({
            title: '4xx Error Rate (%)',
            left: [cfMetric('4xxErrorRate')],
            width: 6, height: 6,
            leftYAxis: { min: 0 },
        }),
        new cw.GraphWidget({
            title: '5xx Error Rate (%)',
            left: [cfMetric('5xxErrorRate')],
            width: 6, height: 6,
            leftYAxis: { min: 0 },
        }),
    );

    // --- Row 2: Renderer Lambda (origin SSR) ---
    dashboard.addWidgets(
        new cw.TextWidget({ markdown: '# Renderer Lambda', width: 24, height: 1 }),
    );
    dashboard.addWidgets(
        new cw.GraphWidget({
            title: 'Invocations',
            left: [renderer.serverFunction.metricInvocations({ statistic: 'Sum' })],
            width: 6, height: 6,
        }),
        new cw.GraphWidget({
            title: 'Errors',
            left: [renderer.serverFunction.metricErrors({ statistic: 'Sum' })],
            width: 6, height: 6,
        }),
        new cw.GraphWidget({
            title: 'Duration (ms)',
            left: [
                renderer.serverFunction.metricDuration({ statistic: 'p50', label: 'P50' }),
                renderer.serverFunction.metricDuration({ statistic: 'p99', label: 'P99' }),
            ],
            width: 6, height: 6,
        }),
        new cw.GraphWidget({
            title: 'Concurrent Executions',
            left: [renderer.serverFunction.metric('ConcurrentExecutions', { statistic: 'Maximum' })],
            width: 6, height: 6,
        }),
    );

    // --- Row 3: API Gateway ---
    const apiMetric = (metricName: string, stat = 'Sum') => new cw.Metric({
        namespace: 'AWS/ApiGateway',
        metricName,
        dimensionsMap: { ApiId: api.httpApi.apiId },
        statistic: stat,
        period: cdk.Duration.minutes(5),
    });

    dashboard.addWidgets(
        new cw.TextWidget({ markdown: '# API Gateway', width: 24, height: 1 }),
    );
    dashboard.addWidgets(
        new cw.GraphWidget({
            title: 'Request Count',
            left: [apiMetric('Count')],
            width: 6, height: 6,
        }),
        new cw.GraphWidget({
            title: 'Latency (ms)',
            left: [
                apiMetric('Latency', 'p50'),
                apiMetric('Latency', 'p99'),
            ],
            width: 6, height: 6,
        }),
        new cw.GraphWidget({
            title: '4xx Errors',
            left: [apiMetric('4xx')],
            width: 6, height: 6,
        }),
        new cw.GraphWidget({
            title: '5xx Errors',
            left: [apiMetric('5xx')],
            width: 6, height: 6,
        }),
    );

    // --- Row 4: DynamoDB ---
    dashboard.addWidgets(
        new cw.TextWidget({ markdown: '# DynamoDB', width: 24, height: 1 }),
    );
    dashboard.addWidgets(
        new cw.GraphWidget({
            title: 'Consumed Read Capacity',
            left: [db.table.metricConsumedReadCapacityUnits({ statistic: 'Sum' })],
            width: 8, height: 6,
        }),
        new cw.GraphWidget({
            title: 'Consumed Write Capacity',
            left: [db.table.metricConsumedWriteCapacityUnits({ statistic: 'Sum' })],
            width: 8, height: 6,
        }),
        new cw.GraphWidget({
            title: 'Throttled Requests',
            left: [db.table.metricThrottledRequestsForOperations({
                operations: [dynamodb.Operation.PUT_ITEM, dynamodb.Operation.GET_ITEM, dynamodb.Operation.QUERY],
                statistic: 'Sum',
            })],
            width: 8, height: 6,
        }),
    );

    // --- Row 5: Cache Management ---
    dashboard.addWidgets(
        new cw.TextWidget({ markdown: '# Cache Management', width: 24, height: 1 }),
    );
    dashboard.addWidgets(
        new cw.GraphWidget({
            title: 'Debounce Flush — Duration (ms)',
            left: [
                debounceFlushFunc.metricDuration({ statistic: 'Average', label: 'Avg' }),
                debounceFlushFunc.metricDuration({ statistic: 'Maximum', label: 'Max' }),
            ],
            right: [debounceFlushFunc.metricErrors({ statistic: 'Sum', label: 'Errors' })],
            width: 8, height: 6,
        }),
        new cw.GraphWidget({
            title: 'Nightly Flush — Duration (ms)',
            left: [
                nightlyFlushFunc.metricDuration({ statistic: 'Average', label: 'Avg' }),
                nightlyFlushFunc.metricDuration({ statistic: 'Maximum', label: 'Max' }),
            ],
            right: [nightlyFlushFunc.metricErrors({ statistic: 'Sum', label: 'Errors' })],
            width: 8, height: 6,
        }),
        new cw.GraphWidget({
            title: 'Revalidation Queue Depth',
            left: [renderer.revalidationQueue.metricApproximateNumberOfMessagesVisible({
                statistic: 'Maximum',
            })],
            width: 8, height: 6,
        }),
    );

    // Outputs
    new cdk.CfnOutput(this, 'TableName', { value: db.table.tableName });
    new cdk.CfnOutput(this, 'AdminPoolId', { value: auth.adminPool.userPoolId });
    new cdk.CfnOutput(this, 'AdminClientId', { value: auth.adminClient.userPoolClientId });
    new cdk.CfnOutput(this, 'PublicPoolId', { value: auth.publicPool.userPoolId });
    new cdk.CfnOutput(this, 'PublicClientId', { value: auth.publicClient.userPoolClientId });
    new cdk.CfnOutput(this, 'Region', { value: this.region });
    new cdk.CfnOutput(this, 'AGENCY RendererUrl', { value: rendererUrl });
    new cdk.CfnOutput(this, 'CloudFrontRendererUrl', { value: cloudFrontUrl });
    new cdk.CfnOutput(this, 'AdminUrl', { value: rootDomain ? `https://admin.${rootDomain}` : `https://${admin.distribution.distributionDomainName}` });
    new cdk.CfnOutput(this, 'MasterKeySecretName', { value: masterKeySecret.secretName });
  }
}
