import type {
  AppType,
  CreateTaskInput,
  ListTasksQuery,
  TaskDto,
  TaskPriority,
  TaskStatus,
  UpdateTaskInput,
} from "@app/api";
import { hc } from "hono/client";

export type {
  CreateTaskInput,
  ListTasksQuery,
  TaskDto,
  TaskPriority,
  TaskStatus,
  UpdateTaskInput,
};

export const api = hc<AppType>("/");

async function parseErrorMessage(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as {
      error?: string | { issues?: Array<{ message?: string }> };
    };
    if (typeof body.error === "string") {
      return body.error;
    }
    const firstIssue = body.error?.issues?.[0]?.message;
    if (firstIssue) {
      return firstIssue;
    }
  } catch {
    // ignore JSON parse errors
  }
  return `Request failed (${response.status})`;
}

export async function fetchTasks(filters: ListTasksQuery): Promise<TaskDto[]> {
  const query: Record<string, string> = {};
  if (filters.status) query.status = filters.status;
  if (filters.priority) query.priority = filters.priority;
  if (filters.q) query.q = filters.q;

  const res = await api.api.tasks.$get({ query });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  const data = await res.json();
  return data.tasks;
}

export async function createTask(input: CreateTaskInput): Promise<TaskDto> {
  const res = await api.api.tasks.$post({ json: input });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  const data = await res.json();
  return data.task;
}

export async function updateTask(
  id: string,
  input: UpdateTaskInput,
): Promise<TaskDto> {
  const res = await api.api.tasks[":id"].$patch({
    param: { id },
    json: input,
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  const data = await res.json();
  return data.task;
}

export async function deleteTask(id: string): Promise<{ deleted: true; id: string }> {
  const res = await api.api.tasks[":id"].$delete({
    param: { id },
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res));
  }
  return res.json();
}
