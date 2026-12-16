import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import * as cdk from "aws-cdk-lib";
import { Match, Template } from "aws-cdk-lib/assertions";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ServerlessStack } from "../lib/serverless-stack";

describe("ServerlessStack CDK assertions", () => {
  let tempWebDir: string;
  let template: Template;

  beforeAll(() => {
    tempWebDir = mkdtempSync(path.join(os.tmpdir(), "web-dist-test-"));
    writeFileSync(path.join(tempWebDir, "index.html"), "<html></html>");

    const app = new cdk.App();
    const stack = new ServerlessStack(app, "TestServerlessStack", {
      stage: "dev",
      webDistPath: tempWebDir,
      env: { account: "111122223333", region: "eu-central-1" },
    });
    template = Template.fromStack(stack);
  });

  afterAll(() => {
    if (tempWebDir) {
      rmSync(tempWebDir, { recursive: true, force: true });
    }
  });

  it("provisions an Aurora DSQL cluster", () => {
    template.resourceCountIs("AWS::DSQL::Cluster", 1);
    template.hasResourceProperties("AWS::DSQL::Cluster", {
      DeletionProtectionEnabled: false,
    });
  });

  it("provisions Node 22 ARM64 Lambda with public Function URL and SSM parameter names only", () => {
    template.hasResourceProperties("AWS::Lambda::Function", {
      Runtime: "nodejs22.x",
      Architectures: ["arm64"],
      MemorySize: 512,
      Environment: {
        Variables: Match.objectLike({
          STAGE: "dev",
          DSQL_USER: "admin",
          BETTER_AUTH_SECRET_PARAM: "/new-serverless-stack/dev/better-auth-secret",
          ORIGIN_VERIFY_SECRET_PARAM:
            "/new-serverless-stack/dev/origin-verify-secret",
        }),
      },
    });

    template.hasResourceProperties("AWS::Lambda::Url", {
      AuthType: "NONE",
    });
  });

  it("grants Lambda IAM permissions for Aurora DSQL, SSM parameters, and KMS via SSM", () => {
    template.hasResourceProperties("AWS::IAM::Policy", {
      PolicyDocument: {
        Statement: Match.arrayWith([
          Match.objectLike({
            Action: ["dsql:DbConnectAdmin", "dsql:DbConnect"],
            Effect: "Allow",
          }),
          Match.objectLike({
            Action: ["ssm:GetParameters", "ssm:GetParameter"],
            Effect: "Allow",
          }),
          Match.objectLike({
            Action: "kms:Decrypt",
            Effect: "Allow",
            Condition: {
              StringEquals: {
                "kms:ViaService": "ssm.eu-central-1.amazonaws.com",
              },
            },
          }),
        ]),
      },
    });
  });

  it("reads the origin-verify SecureString at deploy time via AwsCustomResource", () => {
    template.hasResourceProperties("Custom::AWS", {
      Create: Match.stringLikeRegexp("getParameter.*origin-verify-secret.*WithDecryption.*true"),
      Update: Match.stringLikeRegexp("getParameter.*origin-verify-secret.*WithDecryption.*true"),
    });
  });

  it("creates a private S3 bucket with CloudFront OAC", () => {
    template.hasResourceProperties("AWS::S3::Bucket", {
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      },
    });
    template.resourceCountIs("AWS::CloudFront::OriginAccessControl", 1);
  });

  it("configures CloudFront single-origin routing without CustomErrorResponses", () => {
    const distributions = template.findResources("AWS::CloudFront::Distribution");
    const distProps = Object.values(distributions)[0]?.Properties as {
      DistributionConfig: {
        CustomErrorResponses?: unknown;
        DefaultCacheBehavior: {
          FunctionAssociations?: Array<{ EventType: string }>;
        };
        CacheBehaviors?: Array<{
          PathPattern: string;
          CachePolicyId: string;
          OriginRequestPolicyId: string;
          FunctionAssociations?: Array<{ EventType: string }>;
        }>;
        Origins: Array<{
          OriginCustomHeaders?: Array<{ HeaderName: string }>;
        }>;
      };
    };

    expect(distProps).toBeDefined();
    expect(distProps.DistributionConfig.CustomErrorResponses).toBeUndefined();

    // Default /* behavior has viewer-request SpaRewriteFunction
    expect(
      distProps.DistributionConfig.DefaultCacheBehavior.FunctionAssociations,
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ EventType: "viewer-request" }),
      ]),
    );

    // /api/* behavior has caching disabled, ALL_VIEWER_EXCEPT_HOST_HEADER, and viewer-request host forwarder
    const apiBehavior = distProps.DistributionConfig.CacheBehaviors?.find(
      (b) => b.PathPattern === "/api/*",
    );
    expect(apiBehavior).toBeDefined();
    expect(apiBehavior?.CachePolicyId).toBe(
      "4135ea2d-6df8-44a3-9df3-4b5a84be39ad", // AWS Managed CachingDisabled
    );
    expect(apiBehavior?.OriginRequestPolicyId).toBe(
      "b689b0a8-53d0-40ab-baf2-68738e2966ac", // AWS Managed AllViewerExceptHostHeader
    );
    expect(apiBehavior?.FunctionAssociations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ EventType: "viewer-request" }),
      ]),
    );

    // Lambda origin carries x-origin-verify custom header
    const originWithHeader = distProps.DistributionConfig.Origins.find((o) =>
      o.OriginCustomHeaders?.some((h) => h.HeaderName === "x-origin-verify"),
    );
    expect(originWithHeader).toBeDefined();

    // ApiForwardHostFunction uses x-public-host and avoids CloudFront disallowed x-forwarded-proto
    const functions = template.findResources("AWS::CloudFront::Function");
    const forwardHostEntry = Object.entries(functions).find(([logicalId]) =>
      logicalId.startsWith("ApiForwardHostFunction"),
    );
    expect(forwardHostEntry).toBeDefined();
    const functionCode = (
      forwardHostEntry?.[1]?.Properties as { FunctionCode?: string }
    )?.FunctionCode;
    expect(functionCode).toContain("x-public-host");
    expect(functionCode).not.toContain("x-forwarded-proto");
  });
});
