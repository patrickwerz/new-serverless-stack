import {
  drizzle as drizzleDsql,
  type AwsDsqlDatabase,
} from "@aws/aurora-dsql-drizzle";
import type { ExtractTablesWithRelations } from "drizzle-orm";
import {
  drizzle as drizzlePg,
  type NodePgQueryResultHKT,
} from "drizzle-orm/node-postgres";
import type { PgDatabase, PgTransaction } from "drizzle-orm/pg-core";
import { Pool } from "pg";
import { schema } from "./schema";

export type AppSchema = typeof schema;
export type AppSchemaRelations = ExtractTablesWithRelations<AppSchema>;

export type AppDatabase = PgDatabase<
  NodePgQueryResultHKT,
  AppSchema,
  AppSchemaRelations
> & {
  $client: Pool;
  transactionWithRetry?: AwsDsqlDatabase<AppSchema>["transactionWithRetry"];
};

export type AppTransaction = PgTransaction<
  NodePgQueryResultHKT,
  AppSchema,
  AppSchemaRelations
>;

export interface CreateDsqlDbOptions {
  endpoint: string;
  region?: string;
  user?: string;
  database?: string;
  profile?: string;
  maxConnections?: number;
}

/**
 * Create a Drizzle ORM client backed by Amazon Aurora DSQL with automatic SigV4 IAM auth.
 */
export function createDsqlDb(options: CreateDsqlDbOptions): AppDatabase {
  const db = drizzleDsql({
    connection: {
      host: options.endpoint,
      region: options.region,
      user: options.user ?? "admin",
      database: options.database ?? "postgres",
      profile: options.profile,
      max: options.maxConnections ?? 2,
      idleTimeoutMillis: 30_000,
    },
    schema,
  });

  return db as unknown as AppDatabase;
}

/**
 * Create a standard PostgreSQL Drizzle ORM client for optional local development.
 */
export function createLocalPgDb(databaseUrl: string): AppDatabase {
  const pool = new Pool({
    connectionString: databaseUrl,
    max: 5,
    idleTimeoutMillis: 30_000,
  });
  return drizzlePg(pool, { schema }) as unknown as AppDatabase;
}

/**
 * Execute a write transaction with Aurora DSQL OCC conflict retries when running on DSQL,
 * falling back to standard Drizzle transactions on local PostgreSQL.
 */
export async function withOccRetry<T>(
  db: AppDatabase,
  fn: (tx: AppTransaction) => Promise<T>,
): Promise<T> {
  if (typeof db.transactionWithRetry === "function") {
    return db.transactionWithRetry(fn);
  }
  return db.transaction(fn);
}
