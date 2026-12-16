import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createDsqlDb, createLocalPgDb } from "@app/db";
import { serve } from "@hono/node-server";
import { createApp } from "./app";
import { createAuth } from "./auth";
import { loadRuntimeConfig } from "./config";
import { createDrizzleTaskRepository } from "./tasks-repo";

function loadLocalEnvFiles(): void {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(currentDir, "../../../.env"),
    path.resolve(currentDir, "../.env"),
  ];
  for (const envPath of candidates) {
    if (existsSync(envPath) && typeof process.loadEnvFile === "function") {
      process.loadEnvFile(envPath);
    }
  }
}

async function main(): Promise<void> {
  loadLocalEnvFiles();

  const config = await loadRuntimeConfig();

  const db = config.dsqlEndpoint
    ? createDsqlDb({
        endpoint: config.dsqlEndpoint,
        region: config.awsRegion,
        user: config.dsqlUser,
        maxConnections: 3,
      })
    : config.databaseUrl
      ? createLocalPgDb(config.databaseUrl)
      : null;

  if (!db) {
    throw new Error(
      "Set either DSQL_CLUSTER_ENDPOINT (Aurora DSQL) or DATABASE_URL (local PostgreSQL) to start the API server.",
    );
  }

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

  const port = Number(process.env.PORT ?? 3001);
  serve({ fetch: app.fetch, port }, (info) => {
    console.log(
      `API server listening on http://localhost:${info.port} (db=${config.dsqlEndpoint ? "aurora-dsql" : "postgres"})`,
    );
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
