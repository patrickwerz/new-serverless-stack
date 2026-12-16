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
    .all("/api/auth/*", (c) => deps.authHandler(c.req.raw))
    .route("/api/tasks", createTasksRoutes(deps.repo, deps.getSession));

  return routes;
}

export type AppType = ReturnType<typeof createApp>;
