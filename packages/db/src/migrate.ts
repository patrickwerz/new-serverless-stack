import path from "node:path";
import { fileURLToPath } from "node:url";
import { getMigrationStatus, migrate } from "@aws/aurora-dsql-drizzle";
import { createDsqlDb } from "./client";

async function main(): Promise<void> {
  const endpoint = process.env.DSQL_CLUSTER_ENDPOINT;
  if (!endpoint) {
    throw new Error(
      "DSQL_CLUSTER_ENDPOINT is required (e.g. <cluster-id>.dsql.eu-central-1.on.aws).",
    );
  }

  const region = process.env.AWS_REGION ?? "eu-central-1";
  const user = process.env.DSQL_USER ?? "admin";
  const database = process.env.DSQL_DATABASE ?? "postgres";
  const statusOnly = process.argv.includes("--status");

  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const migrationsFolder = path.resolve(currentDir, "../drizzle");

  const db = createDsqlDb({
    endpoint,
    region,
    user,
    database,
    maxConnections: 1,
  });

  try {
    if (statusOnly) {
      const status = await getMigrationStatus(
        db as unknown as Parameters<typeof getMigrationStatus>[0],
        { migrationsFolder },
      );
      console.log("Aurora DSQL migration status:", status);
      return;
    }

    const result = await migrate(
      db as unknown as Parameters<typeof migrate>[0],
      { migrationsFolder },
    );

    if (!result.success) {
      throw new Error(
        `Aurora DSQL migration failed at ${result.error.migrationName} statement #${result.error.statementIndex}: ${result.error.message}`,
      );
    }

    console.log("Aurora DSQL migrations applied successfully:", result);
  } finally {
    await db.$client.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
