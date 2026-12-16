import { schema, type AppDatabase } from "@app/db";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import type { RuntimeConfig } from "./config";

export function createAuth(db: AppDatabase, config: RuntimeConfig) {
  const allowedHosts = [
    "*.cloudfront.net",
    "localhost",
    "localhost:*",
    "127.0.0.1",
    "127.0.0.1:*",
    ...config.allowedHosts,
  ];

  const trustedOrigins = [
    "https://*.cloudfront.net",
    "http://localhost:5173",
    "http://localhost:3001",
    "http://127.0.0.1:5173",
    "http://127.0.0.1:3001",
    ...config.trustedOrigins,
  ];

  return betterAuth({
    secret: config.betterAuthSecret,
    baseURL: {
      allowedHosts,
      protocol: "auto",
    },
    trustedOrigins,
    database: drizzleAdapter(db, {
      provider: "pg",
      schema,
    }),
    emailAndPassword: {
      enabled: true,
      autoSignIn: true,
    },
    session: {
      cookieCache: {
        enabled: true,
        maxAge: 300,
      },
    },
    advanced: {
      trustedProxyHeaders: true,
      database: {
        generateId: "uuid",
      },
    },
  });
}

export type AppAuth = ReturnType<typeof createAuth>;
