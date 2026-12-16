import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createApp } from "../app";
import type {
  CreateTaskInput,
  ListTasksQuery,
  TaskDto,
  UpdateTaskInput,
} from "../schemas";
import type { TaskRepository } from "../tasks-repo";

function createInMemoryTaskRepo(): TaskRepository {
  const store = new Map<string, TaskDto>();

  return {
    async healthCheck() {
      return true;
    },
    async listByUser(userId: string, filters: ListTasksQuery) {
      const items = [...store.values()].filter((task) => {
        if (task.userId !== userId) return false;
        if (filters.status && task.status !== filters.status) return false;
        if (filters.priority && task.priority !== filters.priority) return false;
        if (filters.q) {
          const needle = filters.q.toLowerCase();
          const matches =
            task.title.toLowerCase().includes(needle) ||
            task.description.toLowerCase().includes(needle);
          if (!matches) return false;
        }
        return true;
      });
      return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },
    async getById(userId: string, taskId: string) {
      const task = store.get(taskId);
      if (!task || task.userId !== userId) return null;
      return task;
    },
    async create(userId: string, input: CreateTaskInput) {
      const now = new Date().toISOString();
      const task: TaskDto = {
        id: randomUUID(),
        userId,
        title: input.title,
        description: input.description ?? "",
        status: input.status ?? "todo",
        priority: input.priority ?? "medium",
        createdAt: now,
        updatedAt: now,
      };
      store.set(task.id, task);
      return task;
    },
    async update(userId: string, taskId: string, input: UpdateTaskInput) {
      const existing = store.get(taskId);
      if (!existing || existing.userId !== userId) return null;
      const updated: TaskDto = {
        ...existing,
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.description !== undefined
          ? { description: input.description }
          : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
        ...(input.priority !== undefined ? { priority: input.priority } : {}),
        updatedAt: new Date().toISOString(),
      };
      store.set(taskId, updated);
      return updated;
    },
    async remove(userId: string, taskId: string) {
      const existing = store.get(taskId);
      if (!existing || existing.userId !== userId) return false;
      store.delete(taskId);
      return true;
    },
  };
}

const USER_A = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "alice@example.com",
  name: "Alice",
};

const USER_B = {
  id: "22222222-2222-4222-8222-222222222222",
  email: "bob@example.com",
  name: "Bob",
};

function setupTestApp(options?: {
  originVerifySecret?: string;
  authHandler?: (request: Request) => Promise<Response>;
  getSession?: (headers: Headers) => Promise<{
    user: typeof USER_A;
    session: { id: string };
  } | null>;
}) {
  const repo = createInMemoryTaskRepo();

  const app = createApp({
    repo,
    originVerifySecret: options?.originVerifySecret,
    authHandler:
      options?.authHandler ??
      (async () => new Response("auth-ok", { status: 200 })),
    getSession:
      options?.getSession ??
      (async (headers) => {
        const token = headers.get("x-test-user");
        if (token === "user-a") {
          return { user: USER_A, session: { id: "sess-a" } };
        }
        if (token === "user-b") {
          return { user: USER_B, session: { id: "sess-b" } };
        }
        return null;
      }),
  });

  return { app, repo };
}

describe("API routes & middleware", () => {
  it("enforces x-origin-verify when configured", async () => {
    const { app } = setupTestApp({ originVerifySecret: "super-secret-token" });

    const missingRes = await app.request("/api/health");
    expect(missingRes.status).toBe(403);

    const wrongRes = await app.request("/api/health", {
      headers: { "x-origin-verify": "wrong" },
    });
    expect(wrongRes.status).toBe(403);

    const validRes = await app.request("/api/health", {
      headers: { "x-origin-verify": "super-secret-token" },
    });
    expect(validRes.status).toBe(200);
    const body = await validRes.json();
    expect(body).toMatchObject({ status: "ok", db: "ok" });
  });

  it("returns 200 from GET /api/health without auth", async () => {
    const { app } = setupTestApp();
    const res = await app.request("/api/health");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.status).toBe("ok");
    expect(body.db).toBe("ok");
    expect(typeof body.timestamp).toBe("string");
  });

  it("returns 401 for unauthenticated /api/tasks requests", async () => {
    const { app } = setupTestApp();
    const listRes = await app.request("/api/tasks");
    expect(listRes.status).toBe(401);

    const createRes = await app.request("/api/tasks", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "Unauthorized task" }),
    });
    expect(createRes.status).toBe(401);
  });

  it("validates request body and UUID route params with 400", async () => {
    const { app } = setupTestApp();

    const emptyTitleRes = await app.request("/api/tasks", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-test-user": "user-a",
      },
      body: JSON.stringify({ title: "   ", priority: "high" }),
    });
    expect(emptyTitleRes.status).toBe(400);

    const badPriorityRes = await app.request("/api/tasks", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-test-user": "user-a",
      },
      body: JSON.stringify({ title: "Valid", priority: "urgent" }),
    });
    expect(badPriorityRes.status).toBe(400);

    const invalidUuidRes = await app.request("/api/tasks/not-a-uuid", {
      headers: { "x-test-user": "user-a" },
    });
    expect(invalidUuidRes.status).toBe(400);
  });

  it("supports full authenticated CRUD lifecycle with filters", async () => {
    const { app } = setupTestApp();
    const authHeaders = {
      "content-type": "application/json",
      "x-test-user": "user-a",
    };

    // Create two tasks
    const createRes1 = await app.request("/api/tasks", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        title: "Wire Aurora DSQL",
        description: "Configure IAM pool and retries",
        status: "in_progress",
        priority: "high",
      }),
    });
    expect(createRes1.status).toBe(201);
    const { task: task1 } = (await createRes1.json()) as { task: TaskDto };
    expect(task1.title).toBe("Wire Aurora DSQL");
    expect(task1.userId).toBe(USER_A.id);

    const createRes2 = await app.request("/api/tasks", {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        title: "Polish UI",
        description: "Add task filters",
        status: "todo",
        priority: "low",
      }),
    });
    expect(createRes2.status).toBe(201);

    // List all
    const listRes = await app.request("/api/tasks", {
      headers: { "x-test-user": "user-a" },
    });
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as { tasks: TaskDto[] };
    expect(listBody.tasks).toHaveLength(2);

    // Filter by status, priority, and search query
    const filteredRes = await app.request(
      "/api/tasks?status=in_progress&priority=high&q=aurora",
      { headers: { "x-test-user": "user-a" } },
    );
    expect(filteredRes.status).toBe(200);
    const filteredBody = (await filteredRes.json()) as { tasks: TaskDto[] };
    expect(filteredBody.tasks).toHaveLength(1);
    expect(filteredBody.tasks[0]?.id).toBe(task1.id);

    // Get by ID
    const getRes = await app.request(`/api/tasks/${task1.id}`, {
      headers: { "x-test-user": "user-a" },
    });
    expect(getRes.status).toBe(200);
    const getBody = (await getRes.json()) as { task: TaskDto };
    expect(getBody.task.id).toBe(task1.id);

    // Update
    const patchRes = await app.request(`/api/tasks/${task1.id}`, {
      method: "PATCH",
      headers: authHeaders,
      body: JSON.stringify({ status: "done", title: "Wired Aurora DSQL" }),
    });
    expect(patchRes.status).toBe(200);
    const patchBody = (await patchRes.json()) as { task: TaskDto };
    expect(patchBody.task.status).toBe("done");
    expect(patchBody.task.title).toBe("Wired Aurora DSQL");

    // Delete
    const deleteRes = await app.request(`/api/tasks/${task1.id}`, {
      method: "DELETE",
      headers: { "x-test-user": "user-a" },
    });
    expect(deleteRes.status).toBe(200);
    const deleteBody = await deleteRes.json();
    expect(deleteBody).toEqual({ deleted: true, id: task1.id });

    // Confirm 404 after delete
    const afterDeleteRes = await app.request(`/api/tasks/${task1.id}`, {
      headers: { "x-test-user": "user-a" },
    });
    expect(afterDeleteRes.status).toBe(404);
  });

  it("isolates tasks across users (user B cannot read/update/delete user A's task)", async () => {
    const { app } = setupTestApp();

    const createRes = await app.request("/api/tasks", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-test-user": "user-a",
      },
      body: JSON.stringify({ title: "Alice private task" }),
    });
    expect(createRes.status).toBe(201);
    const { task } = (await createRes.json()) as { task: TaskDto };

    const bList = await app.request("/api/tasks", {
      headers: { "x-test-user": "user-b" },
    });
    expect(bList.status).toBe(200);
    expect(((await bList.json()) as { tasks: TaskDto[] }).tasks).toHaveLength(
      0,
    );

    const bGet = await app.request(`/api/tasks/${task.id}`, {
      headers: { "x-test-user": "user-b" },
    });
    expect(bGet.status).toBe(404);

    const bPatch = await app.request(`/api/tasks/${task.id}`, {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        "x-test-user": "user-b",
      },
      body: JSON.stringify({ status: "done" }),
    });
    expect(bPatch.status).toBe(404);

    const bDelete = await app.request(`/api/tasks/${task.id}`, {
      method: "DELETE",
      headers: { "x-test-user": "user-b" },
    });
    expect(bDelete.status).toBe(404);
  });

  it("normalizes x-public-host into x-forwarded-host and x-forwarded-proto for auth and session handlers", async () => {
    let capturedAuthRequest: {
      forwardedHost: string | null;
      forwardedProto: string | null;
      body: unknown;
    } | null = null;
    let capturedSessionHeaders: {
      forwardedHost: string | null;
      forwardedProto: string | null;
    } | null = null;

    const { app } = setupTestApp({
      authHandler: async (request) => {
        capturedAuthRequest = {
          forwardedHost: request.headers.get("x-forwarded-host"),
          forwardedProto: request.headers.get("x-forwarded-proto"),
          body: await request.json(),
        };
        return Response.json({ ok: true }, { status: 200 });
      },
      getSession: async (headers) => {
        capturedSessionHeaders = {
          forwardedHost: headers.get("x-forwarded-host"),
          forwardedProto: headers.get("x-forwarded-proto"),
        };
        return { user: USER_A, session: { id: "sess-a" } };
      },
    });

    const authRes = await app.request("/api/auth/sign-up/email", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-public-host": "d111111.cloudfront.net",
      },
      body: JSON.stringify({ email: "alice@example.com", name: "Alice" }),
    });
    expect(authRes.status).toBe(200);
    expect(capturedAuthRequest).toEqual({
      forwardedHost: "d111111.cloudfront.net",
      forwardedProto: "https",
      body: { email: "alice@example.com", name: "Alice" },
    });

    const tasksRes = await app.request("/api/tasks", {
      headers: {
        "x-public-host": "d111111.cloudfront.net",
      },
    });
    expect(tasksRes.status).toBe(200);
    expect(capturedSessionHeaders).toEqual({
      forwardedHost: "d111111.cloudfront.net",
      forwardedProto: "https",
    });
  });
});
