import { GetParametersCommand, SSMClient } from "@aws-sdk/client-ssm";

export interface RuntimeConfig {
  betterAuthSecret: string;
  originVerifySecret?: string;
  dsqlEndpoint?: string;
  dsqlUser: string;
  databaseUrl?: string;
  awsRegion: string;
  allowedHosts: string[];
  trustedOrigins: string[];
}

let cachedConfigPromise: Promise<RuntimeConfig> | null = null;

function parseCommaList(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
}

async function fetchSsmParameters(
  region: string,
  names: string[],
): Promise<Map<string, string>> {
  const uniqueNames = [...new Set(names.filter(Boolean))];
  const values = new Map<string, string>();
  if (uniqueNames.length === 0) {
    return values;
  }

  const client = new SSMClient({ region });
  const response = await client.send(
    new GetParametersCommand({
      Names: uniqueNames,
      WithDecryption: true,
    }),
  );

  if (response.InvalidParameters && response.InvalidParameters.length > 0) {
    throw new Error(
      `Missing SSM parameters: ${response.InvalidParameters.join(", ")}`,
    );
  }

  for (const param of response.Parameters ?? []) {
    if (param.Name && param.Value) {
      values.set(param.Name, param.Value);
    }
  }

  return values;
}

/**
 * Resolve runtime configuration from SSM Parameter Store (in AWS Lambda)
 * or environment variables (in local development), caching cold-start fetches.
 */
export function loadRuntimeConfig(): Promise<RuntimeConfig> {
  if (!cachedConfigPromise) {
    cachedConfigPromise = resolveRuntimeConfig().catch((err) => {
      cachedConfigPromise = null;
      throw err;
    });
  }
  return cachedConfigPromise;
}

async function resolveRuntimeConfig(): Promise<RuntimeConfig> {
  const awsRegion =
    process.env.AWS_REGION ?? process.env.AWS_DEFAULT_REGION ?? "eu-central-1";
  const betterAuthSecretParam = process.env.BETTER_AUTH_SECRET_PARAM;
  const originVerifySecretParam = process.env.ORIGIN_VERIFY_SECRET_PARAM;

  let betterAuthSecret = process.env.BETTER_AUTH_SECRET;
  let originVerifySecret = process.env.ORIGIN_VERIFY_SECRET || undefined;

  if (betterAuthSecretParam || originVerifySecretParam) {
    const paramNames = [
      betterAuthSecretParam ?? "",
      originVerifySecretParam ?? "",
    ].filter(Boolean);
    const fetched = await fetchSsmParameters(awsRegion, paramNames);

    if (betterAuthSecretParam) {
      betterAuthSecret = fetched.get(betterAuthSecretParam);
    }
    if (originVerifySecretParam) {
      originVerifySecret = fetched.get(originVerifySecretParam);
    }
  }

  if (!betterAuthSecret || betterAuthSecret.length < 32) {
    throw new Error(
      "BETTER_AUTH_SECRET (or BETTER_AUTH_SECRET_PARAM in SSM) must be set and at least 32 characters.",
    );
  }

  return {
    betterAuthSecret,
    originVerifySecret,
    dsqlEndpoint: process.env.DSQL_CLUSTER_ENDPOINT || undefined,
    dsqlUser: process.env.DSQL_USER ?? "admin",
    databaseUrl: process.env.DATABASE_URL || undefined,
    awsRegion,
    allowedHosts: parseCommaList(process.env.ALLOWED_HOSTS),
    trustedOrigins: parseCommaList(process.env.TRUSTED_ORIGINS),
  };
}
