import {
  and,
  desc,
  eq,
  ilike,
  or,
  sql,
  tasks,
  withOccRetry,
  type AppDatabase,
  type Task,
} from "@app/db";
import type {
  CreateTaskInput,
  ListTasksQuery,
  TaskDto,
  UpdateTaskInput,
} from "./schemas";

export interface TaskRepository {
  healthCheck(): Promise<boolean>;
  listByUser(userId: string, filters: ListTasksQuery): Promise<TaskDto[]>;
  getById(userId: string, taskId: string): Promise<TaskDto | null>;
  create(userId: string, input: CreateTaskInput): Promise<TaskDto>;
  update(
    userId: string,
    taskId: string,
    input: UpdateTaskInput,
  ): Promise<TaskDto | null>;
  remove(userId: string, taskId: string): Promise<boolean>;
}

export function serializeTask(row: Task): TaskDto {
  return {
    id: row.id,
    userId: row.userId,
    title: row.title,
    description: row.description,
    status: row.status,
    priority: row.priority,
    createdAt:
      row.createdAt instanceof Date
        ? row.createdAt.toISOString()
        : String(row.createdAt),
    updatedAt:
      row.updatedAt instanceof Date
        ? row.updatedAt.toISOString()
        : String(row.updatedAt),
  };
}

export function createDrizzleTaskRepository(db: AppDatabase): TaskRepository {
  return {
    async healthCheck(): Promise<boolean> {
      await db.execute(sql`SELECT 1`);
      return true;
    },

    async listByUser(
      userId: string,
      filters: ListTasksQuery,
    ): Promise<TaskDto[]> {
      const conditions = [eq(tasks.userId, userId)];

      if (filters.status) {
        conditions.push(eq(tasks.status, filters.status));
      }
      if (filters.priority) {
        conditions.push(eq(tasks.priority, filters.priority));
      }
      if (filters.q) {
        const pattern = `%${filters.q}%`;
        const searchCondition = or(
          ilike(tasks.title, pattern),
          ilike(tasks.description, pattern),
        );
        if (searchCondition) {
          conditions.push(searchCondition);
        }
      }

      const rows = await db
        .select()
        .from(tasks)
        .where(and(...conditions))
        .orderBy(desc(tasks.createdAt));

      return rows.map(serializeTask);
    },

    async getById(userId: string, taskId: string): Promise<TaskDto | null> {
      const [row] = await db
        .select()
        .from(tasks)
        .where(and(eq(tasks.id, taskId), eq(tasks.userId, userId)))
        .limit(1);

      return row ? serializeTask(row) : null;
    },

    async create(userId: string, input: CreateTaskInput): Promise<TaskDto> {
      const [created] = await withOccRetry(db, (tx) =>
        tx
          .insert(tasks)
          .values({
            userId,
            title: input.title,
            description: input.description,
            status: input.status,
            priority: input.priority,
          })
          .returning(),
      );

      if (!created) {
        throw new Error("Failed to insert task");
      }

      return serializeTask(created);
    },

    async update(
      userId: string,
      taskId: string,
      input: UpdateTaskInput,
    ): Promise<TaskDto | null> {
      const [updated] = await withOccRetry(db, (tx) =>
        tx
          .update(tasks)
          .set({
            ...(input.title !== undefined ? { title: input.title } : {}),
            ...(input.description !== undefined
              ? { description: input.description }
              : {}),
            ...(input.status !== undefined ? { status: input.status } : {}),
            ...(input.priority !== undefined
              ? { priority: input.priority }
              : {}),
            updatedAt: new Date(),
          })
          .where(and(eq(tasks.id, taskId), eq(tasks.userId, userId)))
          .returning(),
      );

      return updated ? serializeTask(updated) : null;
    },

    async remove(userId: string, taskId: string): Promise<boolean> {
      const deleted = await withOccRetry(db, (tx) =>
        tx
          .delete(tasks)
          .where(and(eq(tasks.id, taskId), eq(tasks.userId, userId)))
          .returning({ id: tasks.id }),
      );

      return deleted.length > 0;
    },
  };
}
