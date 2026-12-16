# New Serverless Stack

Serverless full-stack TypeScript CRUD demo following a single request from the browser through CloudFront, S3, a Hono Lambda Function URL, BetterAuth, and Drizzle ORM down to Amazon Aurora DSQL — provisioned with **AWS CDK**.

## Architecture

```text
Browser (Vite + React + TanStack Router + TanStack Query + Tailwind + shadcn/ui)
   │  HTTPS (single origin)
   ▼
Amazon CloudFront (cloudfront.Distribution)
   ├─ /*      ──► S3 Bucket (SPA assets; CloudFront Function viewer-request fallback → /index.html)
   └─ /api/*  ──► AWS Lambda Function URL (no API Gateway; cookies/auth forwarded, caching disabled)
                     │
                     ▼
                 AWS Lambda (Hono + Zod + BetterAuth)
                     │  TLS + SigV4 IAM Auth (no VPC / no NAT / no RDS Proxy)
                     ▼
                 Amazon Aurora DSQL (dsql.CfnCluster + Drizzle ORM)
```

## Technology Decisions

| Layer | Choice | Key Design Notes |
| --- | --- | --- |
| **IaC** | **AWS CDK** (`aws-cdk-lib`) | Standard CloudFormation state and full CloudFront / IAM transparency with no extra IaC engine. |
| **Secrets & Parameters** | **AWS SSM Parameter Store** (`SecureString`, Standard tier — **$0/mo**) | Stores `BETTER_AUTH_SECRET` (and optional `x-origin-verify` origin secret), avoiding Secrets Manager's $0.40/secret/mo fee. Because CloudFormation cannot create `SecureString` parameters natively, parameters are seeded via AWS CLI (`aws ssm put-parameter --type SecureString`) or a custom resource and fetched/cached at Lambda cold start. |
| **Edge & Routing** | **Amazon CloudFront** (`cloudfront.Distribution`) | Serves `/*` from a private S3 bucket (via OAC) with a viewer-request CloudFront Function for SPA `index.html` fallback (preserving real API 404s on `/api/*`). Routes `/api/*` to a Lambda Function URL with caching disabled, cookies/auth forwarded, and a viewer-request CloudFront Function copying `Host` → `x-forwarded-host`. |
| **Frontend SPA** | **Vite + React + TypeScript + TanStack Router + TanStack Query + Tailwind CSS + shadcn/ui** | Pure static SPA (no SSR / no OpenNext ISR loops). End-to-end typed API calls via Hono RPC (`hc<AppType>`). |
| **Backend API** | **Hono** (`hono/aws-lambda`) + **Zod** on a **Lambda Function URL** | Single "lambdalith" function for better warm container and DB pool reuse, zero API Gateway cost/hop overhead, and clean portability to containers/EKS later. |
| **Authentication** | **BetterAuth** (MIT, self-hosted inside Hono) | Users and sessions live in Aurora DSQL via `@better-auth/drizzle-adapter`. Configured with `baseURL` pointing to the CloudFront origin, `trustedProxyHeaders: true`, and UUID primary keys. |
| **Database & ORM** | **Amazon Aurora DSQL** (`dsql.CfnCluster`) + **Drizzle ORM** (`@aws/aurora-dsql-drizzle`) | Serverless PostgreSQL-compatible distributed SQL with scale-to-zero compute and permanent free tier (100K DPUs + 1 GiB-mo). Uses SigV4 IAM auth (no VPC), application-generated UUID primary keys (no `SERIAL`), statement-by-statement DDL migrations, and `db.transactionWithRetry(...)` for Optimistic Concurrency Control (OCC) conflicts. |

