import { createDsqlDb } from "@app/db";
import { handle, type LambdaContext, type LambdaEvent } from "@hono/aws-lambda";
import { createApp } from "./app";
import { createAuth } from "./auth";
import { loadRuntimeConfig } from "./config";
import { createDrizzleTaskRepository } from "./tasks-repo";

type LambdaHandler = ReturnType<typeof handle>;

let cachedHandlerPromise: Promise<LambdaHandler> | null = null;

async function initHandler(): Promise<LambdaHandler> {
  const config = await loadRuntimeConfig();

  if (!config.dsqlEndpoint) {
    throw new Error("DSQL_CLUSTER_ENDPOINT must be set in AWS Lambda.");
  }

  // Instantiate the Aurora DSQL Drizzle pool once per warm Lambda container.
  const db = createDsqlDb({
    endpoint: config.dsqlEndpoint,
    region: config.awsRegion,
    user: config.dsqlUser,
    maxConnections: 2,
  });

  const auth = createAuth(db, config);
  const repo = createDrizzleTaskRepository(db);

  const app = createApp({
    repo,
    authHandler: (req) => auth.handler(req),
    getSession: async (headers) => {
      const res = await auth.api.getSession({ headers });
      if (!res) return null;
      return {
        user: {
          id: res.user.id,
          email: res.user.email,
          name: res.user.name,
        },
        session: { id: res.session.id },
      };
    },
    originVerifySecret: config.originVerifySecret,
  });

  return handle(app);
}

function getHandler(): Promise<LambdaHandler> {
  if (!cachedHandlerPromise) {
    cachedHandlerPromise = initHandler().catch((err) => {
      cachedHandlerPromise = null;
      throw err;
    });
  }
  return cachedHandlerPromise;
}

export const handler = async (event: LambdaEvent, context: LambdaContext) => {
  const honoHandler = await getHandler();
  return honoHandler(event, context);
};
