# New Serverless Stack

Full-stack TypeScript CRUD demo following a single request from the browser through **Amazon CloudFront**, **Amazon S3**, an **AWS Lambda Function URL** running **Hono v5**, **BetterAuth** (email & password), and **Drizzle ORM** down to **Amazon Aurora DSQL** — provisioned with **AWS CDK** in `eu-central-1`.

## Architecture

```text
Browser (Vite 8 + React 19 + TanStack Router + TanStack Query + Tailwind v4 + shadcn/ui)
   │  HTTPS — single origin (https://<dist>.cloudfront.net)
   ▼
Amazon CloudFront (cloudfront.Distribution)
   ├─ /*      ──► Private S3 Bucket via OAC
   │              (SpaRewriteFunction: extensionless paths → /index.html;
   │               no distribution-level 403/404 CustomErrorResponses)
   └─ /api/*  ──► AWS Lambda Function URL (AuthType: NONE; caching disabled)
                  • Injects x-origin-verify header from SSM SecureString
                  • ApiForwardHostFunction copies Host → x-public-host (normalized by Hono)
                     │
                     ▼
                 AWS Lambda (Node.js 22 ARM64, ESM lambdalith)
                  • Hono v5 + Zod validation + x-origin-verify guard
                  • BetterAuth (/api/auth/* — email & password, cookie cache)
                  • Tasks CRUD (/api/tasks/* — owner-scoped + OCC retries)
                  • Loads & caches secrets at cold start from SSM Parameter Store
                     │  TLS + SigV4 IAM Auth (no VPC / no NAT / no RDS Proxy)
                     ▼
                 Amazon Aurora DSQL (dsql.CfnCluster + @aws/aurora-dsql-drizzle)
```

## Monorepo Layout

```text
new-serverless-stack/
├── infra/                   # @app/infra — AWS CDK stack + assertion tests
├── packages/
│   ├── db/                  # @app/db    — Drizzle schema (BetterAuth + tasks), DSQL client, migrations
│   ├── api/                 # @app/api   — Hono v5 app, BetterAuth, Zod schemas, Lambda & local dev entries
│   └── web/                 # @app/web   — Vite + React + TanStack Router/Query + shadcn/ui + hc<AppType>
└── scripts/
    └── seed-ssm.sh          # Seeds SSM Parameter Store SecureString secrets ($0/mo Standard tier)
```

## Key Design Decisions

- **AWS CDK (`aws-cdk-lib`) in `eu-central-1`:** Standard CloudFormation state with full CloudFront, OAC, and IAM control.
- **Zero-cost Secrets in AWS SSM Parameter Store (`SecureString`, Standard tier — `$0/mo`):**
  - `/new-serverless-stack/<stage>/better-auth-secret`
  - `/new-serverless-stack/<stage>/origin-verify-secret`
  - The Hono Lambda receives only parameter names via environment variables and decrypts/caches values once at cold start via `@aws-sdk/client-ssm`.
  - CloudFront receives the `x-origin-verify` header value at deploy time via an `AwsCustomResource` (`SSM:getParameter` with `WithDecryption: true`, `installLatestAwsSdk: false`) because CloudFormation does not support `{{resolve:ssm-secure:...}}` inside `OriginCustomHeaders`.
- **Single-Origin CloudFront Routing:**
  - `SpaRewriteFunction` (viewer-request on `/*`) rewrites extensionless SPA routes to `/index.html` without hijacking `/api/*` `404` JSON responses.
  - `ApiForwardHostFunction` (viewer-request on `/api/*`) copies the public CloudFront `Host` header into `x-public-host` (avoiding CloudFront's disallowed `x-forwarded-proto` edge header restriction), which Hono normalizes into `x-forwarded-host` and `x-forwarded-proto` so BetterAuth (`trustedProxyHeaders: true` + `*.cloudfront.net` `allowedHosts`) works without any CloudFront ↔ Lambda circular dependency.
- **Aurora DSQL + Drizzle ORM (`@aws/aurora-dsql-drizzle`):**
  - SigV4 IAM authentication (`dsql:DbConnectAdmin` / `dsql:DbConnect`), no VPC or NAT Gateway required.
  - UUID primary keys (`defaultRandom()`), DSQL-linted statement-by-statement DDL migrations (`CREATE [UNIQUE] INDEX ASYNC`), and `db.transactionWithRetry(...)` for Optimistic Concurrency Control (OCC) conflict retries.
- **End-to-End Type Safety:**
  - `@app/web` imports `type { AppType }` from `@app/api` and uses `hc<AppType>("/")` inside TanStack Query hooks alongside TanStack Router file-based routes and Zod-validated URL search params.

## Prerequisites & Local Development

- **Node.js 22+** and **npm 10+**
- **AWS CLI v2** configured with SSO (for deploying and connecting to Aurora DSQL)

1. Install dependencies and build workspace packages:
   ```bash
   npm install
   npm run build
   ```

2. Configure local environment variables:
   ```bash
   cp .env.example .env
   ```
   Set either `DSQL_CLUSTER_ENDPOINT` (connecting to a dev Aurora DSQL cluster using your local `AWS_PROFILE` / SSO credentials) or `DATABASE_URL` (local PostgreSQL).

3. Run the API and Vite dev servers in two terminals (Vite proxies `/api/*` to `http://localhost:3001`):
   ```bash
   npm run dev:api
   npm run dev:web
   ```

## Scripts

| Command | Description |
| --- | --- |
| `npm run build` | Build `@app/db`, `@app/api`, `@app/web`, and type-check `@app/infra` |
| `npm run typecheck` | Run `tsc --noEmit` across all workspaces |
| `npm run test` | Run Vitest suites in `@app/api` and `@app/infra` |
| `npm run db:generate` | Generate and `dsql-lint` SQL migrations into `packages/db/drizzle/` |
| `npm run db:status` | Check pending vs applied migrations on Aurora DSQL |
| `npm run db:migrate` | Apply pending migrations statement-by-statement to Aurora DSQL |
| `npm run infra:synth` | Synthesize the CDK CloudFormation template offline |
| `npm run infra:deploy` | Deploy the stack to AWS |

## AWS Deployment Runbook (`eu-central-1`)

1. **Authenticate AWS CLI & bootstrap CDK (once per account/region):**
   ```bash
   aws configure sso
   aws sso login --profile <your-profile>
   export AWS_PROFILE=<your-profile>
   export AWS_REGION=eu-central-1
   npx --workspace @app/infra cdk bootstrap
   ```

2. **Seed SSM Parameter Store `SecureString` secrets (`$0/mo`):**
   ```bash
   ./scripts/seed-ssm.sh --stage dev --region eu-central-1
   ```

3. **Build & deploy infrastructure + SPA:**
   ```bash
   npm run build
   npm run infra:deploy
   ```
   Note the stack outputs (`AppUrl`, `DsqlClusterEndpoint`, `ApiFunctionUrl`).

4. **Apply Aurora DSQL schema migrations:**
   ```bash
   DSQL_CLUSTER_ENDPOINT=<DsqlClusterEndpoint-output> AWS_REGION=eu-central-1 npm run db:migrate
   ```

5. **Open `AppUrl`** (`https://<dist>.cloudfront.net`), create an account, and test end-to-end Tasks CRUD against Aurora DSQL.
