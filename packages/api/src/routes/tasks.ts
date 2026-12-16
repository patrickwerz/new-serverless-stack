import { zValidator } from "@hono/zod-validator";
import { Hono } from "hono";
import {
  createTaskSchema,
  listTasksQuerySchema,
  taskIdParamSchema,
  updateTaskSchema,
} from "../schemas";
import type { TaskRepository } from "../tasks-repo";

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
}

export interface AuthSessionResult {
  user: AuthenticatedUser;
  session: { id: string };
}

export type SessionResolver = (
  headers: Headers,
) => Promise<AuthSessionResult | null>;

type TasksEnv = {
  Variables: {
    user: AuthenticatedUser;
  };
};

export function createTasksRoutes(
  repo: TaskRepository,
  getSession: SessionResolver,
) {
  return new Hono<TasksEnv>()
    .use("*", async (c, next) => {
      const result = await getSession(c.req.raw.headers);
      if (!result) {
        return c.json({ error: "Unauthorized" }, 401);
      }
      c.set("user", result.user);
      await next();
    })
    .get("/", zValidator("query", listTasksQuerySchema), async (c) => {
      const user = c.get("user");
      const filters = c.req.valid("query");
      const items = await repo.listByUser(user.id, filters);
      return c.json({ tasks: items }, 200);
    })
    .post("/", zValidator("json", createTaskSchema), async (c) => {
      const user = c.get("user");
      const input = c.req.valid("json");
      const task = await repo.create(user.id, input);
      return c.json({ task }, 201);
    })
    .get("/:id", zValidator("param", taskIdParamSchema), async (c) => {
      const user = c.get("user");
      const { id } = c.req.valid("param");
      const task = await repo.getById(user.id, id);
      if (!task) {
        return c.json({ error: "Task not found" }, 404);
      }
      return c.json({ task }, 200);
    })
    .patch(
      "/:id",
      zValidator("param", taskIdParamSchema),
      zValidator("json", updateTaskSchema),
      async (c) => {
        const user = c.get("user");
        const { id } = c.req.valid("param");
        const input = c.req.valid("json");
        const task = await repo.update(user.id, id, input);
        if (!task) {
          return c.json({ error: "Task not found" }, 404);
        }
        return c.json({ task }, 200);
      },
    )
    .delete("/:id", zValidator("param", taskIdParamSchema), async (c) => {
      const user = c.get("user");
      const { id } = c.req.valid("param");
      const deleted = await repo.remove(user.id, id);
      if (!deleted) {
        return c.json({ error: "Task not found" }, 404);
      }
      return c.json({ deleted: true as const, id }, 200);
    });
}
