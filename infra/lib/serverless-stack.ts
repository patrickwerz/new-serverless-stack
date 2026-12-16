import path from "node:path";
import { fileURLToPath } from "node:url";
import * as cdk from "aws-cdk-lib";
import * as cloudfront from "aws-cdk-lib/aws-cloudfront";
import * as origins from "aws-cdk-lib/aws-cloudfront-origins";
import * as dsql from "aws-cdk-lib/aws-dsql";
import * as iam from "aws-cdk-lib/aws-iam";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as lambdaNodejs from "aws-cdk-lib/aws-lambda-nodejs";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as s3deploy from "aws-cdk-lib/aws-s3-deployment";
import * as cr from "aws-cdk-lib/custom-resources";
import { Construct } from "constructs";

const currentDir = path.dirname(fileURLToPath(import.meta.url));

export interface ServerlessStackProps extends cdk.StackProps {
  stage?: string;
  originVerifyVersion?: string;
  webDistPath?: string;
}

export class ServerlessStack extends cdk.Stack {
  public readonly distribution: cloudfront.Distribution;
  public readonly dsqlCluster: dsql.CfnCluster;
  public readonly apiFunction: lambdaNodejs.NodejsFunction;

  constructor(scope: Construct, id: string, props: ServerlessStackProps = {}) {
    super(scope, id, props);

    const stage = props.stage ?? "dev";
    const originVerifyVersion = props.originVerifyVersion ?? "1";
    const webDistPath =
      props.webDistPath ??
      path.resolve(currentDir, "../../packages/web/dist");

    const paramPrefix = `/new-serverless-stack/${stage}`;
    const betterAuthSecretParamName = `${paramPrefix}/better-auth-secret`;
    const originVerifySecretParamName = `${paramPrefix}/origin-verify-secret`;

    const betterAuthSecretParamArn = `arn:aws:ssm:${this.region}:${this.account}:parameter${betterAuthSecretParamName}`;
    const originVerifySecretParamArn = `arn:aws:ssm:${this.region}:${this.account}:parameter${originVerifySecretParamName}`;

    // 1. Amazon Aurora DSQL cluster (scale-to-zero, IAM auth, no VPC needed)
    this.dsqlCluster = new dsql.CfnCluster(this, "DsqlCluster", {
      deletionProtectionEnabled: stage === "prod",
    });

    // 2. Hono + BetterAuth + Drizzle "lambdalith" function
    this.apiFunction = new lambdaNodejs.NodejsFunction(this, "ApiFunction", {
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64,
      memorySize: 512,
      timeout: cdk.Duration.seconds(29),
      entry: path.resolve(currentDir, "../../packages/api/src/lambda.ts"),
      depsLockFilePath: path.resolve(currentDir, "../../package-lock.json"),
      bundling: {
        format: lambdaNodejs.OutputFormat.ESM,
        target: "node22",
        mainFields: ["module", "main"],
        sourceMap: true,
        externalModules: [],
        banner:
          "import { createRequire } from 'module'; const require = createRequire(import.meta.url);",
      },
      environment: {
        STAGE: stage,
        DSQL_CLUSTER_ENDPOINT: this.dsqlCluster.attrEndpoint,
        DSQL_USER: "admin",
        BETTER_AUTH_SECRET_PARAM: betterAuthSecretParamName,
        ORIGIN_VERIFY_SECRET_PARAM: originVerifySecretParamName,
      },
    });

    this.apiFunction.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ["dsql:DbConnectAdmin", "dsql:DbConnect"],
        resources: [this.dsqlCluster.attrResourceArn],
      }),
    );

    this.apiFunction.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ["ssm:GetParameters", "ssm:GetParameter"],
        resources: [betterAuthSecretParamArn, originVerifySecretParamArn],
      }),
    );

    this.apiFunction.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ["kms:Decrypt"],
        resources: [`arn:aws:kms:${this.region}:${this.account}:key/*`],
        conditions: {
          StringEquals: {
            "kms:ViaService": `ssm.${this.region}.amazonaws.com`,
          },
        },
      }),
    );

    const fnUrl = this.apiFunction.addFunctionUrl({
      authType: lambda.FunctionUrlAuthType.NONE,
    });

    // 3. Deploy-time SSM SecureString reader for CloudFront OriginCustomHeaders
    // (CloudFormation cannot resolve {{resolve:ssm-secure:...}} directly in CloudFront headers.)
    const originVerifyReader = new cr.AwsCustomResource(
      this,
      "OriginVerifyParamReader",
      {
        installLatestAwsSdk: false,
        onCreate: {
          service: "SSM",
          action: "getParameter",
          parameters: {
            Name: originVerifySecretParamName,
            WithDecryption: true,
          },
          physicalResourceId: cr.PhysicalResourceId.of(
            `origin-verify-${stage}-v${originVerifyVersion}`,
          ),
        },
        onUpdate: {
          service: "SSM",
          action: "getParameter",
          parameters: {
            Name: originVerifySecretParamName,
            WithDecryption: true,
          },
          physicalResourceId: cr.PhysicalResourceId.of(
            `origin-verify-${stage}-v${originVerifyVersion}`,
          ),
        },
        policy: cr.AwsCustomResourcePolicy.fromStatements([
          new iam.PolicyStatement({
            actions: ["ssm:GetParameter"],
            resources: [originVerifySecretParamArn],
          }),
          new iam.PolicyStatement({
            actions: ["kms:Decrypt"],
            resources: [`arn:aws:kms:${this.region}:${this.account}:key/*`],
            conditions: {
              StringEquals: {
                "kms:ViaService": `ssm.${this.region}.amazonaws.com`,
              },
            },
          }),
        ]),
      },
    );

    const originVerifyHeaderValue =
      originVerifyReader.getResponseField("Parameter.Value");

    // 4. Private S3 bucket for Vite SPA static assets
    const siteBucket = new s3.Bucket(this, "SiteBucket", {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    // 5. CloudFront Functions: SPA fallback (/* only) & forwarded host preservation (/api/*)
    const spaRewriteFn = new cloudfront.Function(this, "SpaRewriteFunction", {
      runtime: cloudfront.FunctionRuntime.JS_2_0,
      code: cloudfront.FunctionCode.fromInline(`
function handler(event) {
  var request = event.request;
  var uri = request.uri;
  if (uri === "/" || uri === "/api" || uri.indexOf("/api/") === 0) {
    return request;
  }
  var lastSlash = uri.lastIndexOf("/");
  var lastSegment = lastSlash >= 0 ? uri.slice(lastSlash + 1) : uri;
  if (lastSegment.indexOf(".") === -1) {
    request.uri = "/index.html";
  }
  return request;
}
      `.trim()),
    });

    const apiForwardHostFn = new cloudfront.Function(
      this,
      "ApiForwardHostFunction",
      {
        runtime: cloudfront.FunctionRuntime.JS_2_0,
        code: cloudfront.FunctionCode.fromInline(`
function handler(event) {
  var request = event.request;
  if (request.headers.host && request.headers.host.value) {
    request.headers["x-forwarded-host"] = { value: request.headers.host.value };
  }
  request.headers["x-forwarded-proto"] = { value: "https" };
  return request;
}
        `.trim()),
      },
    );

    // 6. Single-origin CloudFront Distribution (no CustomErrorResponses so API 404s stay JSON)
    this.distribution = new cloudfront.Distribution(this, "Distribution", {
      defaultRootObject: "index.html",
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(siteBucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
        functionAssociations: [
          {
            function: spaRewriteFn,
            eventType: cloudfront.FunctionEventType.VIEWER_REQUEST,
          },
        ],
      },
      additionalBehaviors: {
        "/api/*": {
          origin: new origins.FunctionUrlOrigin(fnUrl, {
            customHeaders: {
              "x-origin-verify": originVerifyHeaderValue,
            },
          }),
          allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
          cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
          originRequestPolicy:
            cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
          viewerProtocolPolicy:
            cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
          functionAssociations: [
            {
              function: apiForwardHostFn,
              eventType: cloudfront.FunctionEventType.VIEWER_REQUEST,
            },
          ],
        },
      },
    });

    new s3deploy.BucketDeployment(this, "DeploySite", {
      sources: [s3deploy.Source.asset(webDistPath)],
      destinationBucket: siteBucket,
      distribution: this.distribution,
      distributionPaths: ["/*"],
    });

    new cdk.CfnOutput(this, "AppUrl", {
      value: `https://${this.distribution.distributionDomainName}`,
    });
    new cdk.CfnOutput(this, "DsqlClusterEndpoint", {
      value: this.dsqlCluster.attrEndpoint,
    });
    new cdk.CfnOutput(this, "DsqlClusterArn", {
      value: this.dsqlCluster.attrResourceArn,
    });
    new cdk.CfnOutput(this, "ApiFunctionUrl", {
      value: fnUrl.url,
    });
    new cdk.CfnOutput(this, "BetterAuthSecretParam", {
      value: betterAuthSecretParamName,
    });
    new cdk.CfnOutput(this, "OriginVerifySecretParam", {
      value: originVerifySecretParamName,
    });
  }
}
