import * as cdk from "aws-cdk-lib";
import { ServerlessStack } from "../lib/serverless-stack";

const app = new cdk.App();

const stage =
  (app.node.tryGetContext("stage") as string | undefined) ?? "dev";
const region =
  (app.node.tryGetContext("region") as string | undefined) ??
  process.env.AWS_REGION ??
  process.env.AWS_DEFAULT_REGION ??
  "eu-central-1";
const originVerifyVersion =
  (app.node.tryGetContext("originVerifyVersion") as string | undefined) ?? "1";

new ServerlessStack(app, `NewServerlessStack-${stage}`, {
  stage,
  originVerifyVersion,
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region,
  },
});
