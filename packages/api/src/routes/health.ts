import { Hono } from "hono";
import type { TaskRepository } from "../tasks-repo";

export function createHealthRoutes(repo: TaskRepository) {
  return new Hono().get("/", async (c) => {
    try {
      const dbStatus = await repo.healthCheck();
      return c.json(
        {
          status: "ok" as const,
          db: dbStatus ? ("ok" as const) : ("skipped" as const),
          timestamp: new Date().toISOString(),
        },
        200,
      );
    } catch (err) {
      console.error("Health check database error:", err);
      return c.json(
        {
          status: "error" as const,
          db: "error" as const,
          timestamp: new Date().toISOString(),
        },
        503,
      );
    }
  });
}
