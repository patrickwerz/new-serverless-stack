import { Hono } from "hono";
import { createOriginVerifyMiddleware } from "./middleware/origin-verify";
import { createHealthRoutes } from "./routes/health";
import { createTasksRoutes, type SessionResolver } from "./routes/tasks";
import type { TaskRepository } from "./tasks-repo";

export interface AppDependencies {
  repo: TaskRepository;
  getSession: SessionResolver;
  authHandler: (request: Request) => Promise<Response>;
  originVerifySecret?: string;
}

function normalizeForwardedHeaders(input: Headers): Headers {
  const publicHost = input.get("x-public-host");
  if (!publicHost) {
    return input;
  }
  const headers = new Headers(input);
  headers.set("x-forwarded-host", publicHost);
  headers.set(
    "x-forwarded-proto",
    input.get("cloudfront-forwarded-proto") ??
      input.get("x-forwarded-proto") ??
      "https",
  );
  return headers;
}

function normalizeForwardedRequest(request: Request): Request {
  if (!request.headers.get("x-public-host")) {
    return request;
  }
  return new Request(request, {
    headers: normalizeForwardedHeaders(request.headers),
  });
}

export function createApp(deps: AppDependencies) {
  const app = new Hono();

  app.use("*", createOriginVerifyMiddleware(deps.originVerifySecret));

  app.onError((err, c) => {
    console.error("Unhandled API error:", err);
    return c.json({ error: "Internal Server Error" }, 500);
  });

  app.notFound((c) => {
    return c.json({ error: "Not Found" }, 404);
  });

  const routes = app
    .route("/api/health", createHealthRoutes(deps.repo))
    .all("/api/auth/*", (c) =>
      deps.authHandler(normalizeForwardedRequest(c.req.raw)),
    )
    .route(
      "/api/tasks",
      createTasksRoutes(deps.repo, (headers) =>
        deps.getSession(normalizeForwardedHeaders(headers)),
      ),
    );

  return routes;
}

export type AppType = ReturnType<typeof createApp>;
