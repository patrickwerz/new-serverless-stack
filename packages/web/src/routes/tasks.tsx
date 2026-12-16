import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { Plus, Search } from "lucide-react";
import { z } from "zod";
import { TaskCard } from "@/components/task-card";
import { TaskFormDialog } from "@/components/task-form-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import {
  createTask,
  deleteTask,
  fetchTasks,
  updateTask,
  type CreateTaskInput,
  type TaskDto,
  type TaskPriority,
  type TaskStatus,
} from "@/lib/api-client";
import { authClient } from "@/lib/auth-client";

const tasksSearchSchema = z.object({
  status: z
    .enum(["all", "todo", "in_progress", "done"])
    .optional()
    .catch(undefined),
  priority: z
    .enum(["all", "low", "medium", "high"])
    .optional()
    .catch(undefined),
  q: z.string().optional().catch(undefined),
});

export const Route = createFileRoute("/tasks")({
  validateSearch: (search: Record<string, unknown>) =>
    tasksSearchSchema.parse(search),
  beforeLoad: async () => {
    const { data } = await authClient.getSession();
    if (!data?.user) {
      throw redirect({ to: "/login" });
    }
    return { user: data.user };
  },
  component: TasksPage,
});

function TasksPage() {
  const search = Route.useSearch();
  const { queryClient } = Route.useRouteContext();
  const navigate = useNavigate({ from: Route.fullPath });

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<TaskDto | null>(null);

  const statusFilter = search.status ?? "all";
  const priorityFilter = search.priority ?? "all";
  const queryText = search.q ?? "";

  const filters = {
    status: statusFilter === "all" ? undefined : (statusFilter as TaskStatus),
    priority:
      priorityFilter === "all" ? undefined : (priorityFilter as TaskPriority),
    q: queryText.trim() || undefined,
  };

  const tasksQuery = useQuery({
    queryKey: ["tasks", filters],
    queryFn: () => fetchTasks(filters),
  });

  const invalidateTasks = () =>
    queryClient.invalidateQueries({ queryKey: ["tasks"] });

  const createMutation = useMutation({
    mutationFn: createTask,
    onSuccess: invalidateTasks,
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, input }: { id: string; input: Partial<CreateTaskInput> }) =>
      updateTask(id, input),
    onSuccess: invalidateTasks,
  });

  const deleteMutation = useMutation({
    mutationFn: deleteTask,
    onSuccess: invalidateTasks,
  });

  const tasks = tasksQuery.data ?? [];
  const counts = tasks.reduce(
    (acc, task) => {
      acc.total += 1;
      acc[task.status] += 1;
      return acc;
    },
    { total: 0, todo: 0, in_progress: 0, done: 0 },
  );

  const isMutating =
    createMutation.isPending ||
    updateMutation.isPending ||
    deleteMutation.isPending;

  async function handleFormSubmit(values: CreateTaskInput) {
    if (editingTask) {
      await updateMutation.mutateAsync({ id: editingTask.id, input: values });
    } else {
      await createMutation.mutateAsync(values);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Tasks</h1>
          <p className="text-sm text-muted-foreground">
            Typed end-to-end via Hono RPC, TanStack Router, TanStack Query, and
            Aurora DSQL.
          </p>
        </div>

        <Button
          type="button"
          onClick={() => {
            setEditingTask(null);
            setDialogOpen(true);
          }}
        >
          <Plus className="h-4 w-4" />
          New Task
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: "Total", value: counts.total },
          { label: "To Do", value: counts.todo },
          { label: "In Progress", value: counts.in_progress },
          { label: "Done", value: counts.done },
        ].map((stat) => (
          <Card key={stat.label}>
            <CardContent className="p-4">
              <p className="text-xs font-medium text-muted-foreground">
                {stat.label}
              </p>
              <p className="mt-1 text-2xl font-semibold">{stat.value}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="flex flex-col gap-3 sm:flex-row">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Search tasks..."
            value={queryText}
            onChange={(e) =>
              navigate({
                search: (prev) => ({
                  ...prev,
                  q: e.target.value || undefined,
                }),
                replace: true,
              })
            }
            className="pl-9"
          />
        </div>

        <Select
          aria-label="Filter by status"
          value={statusFilter}
          onChange={(e) => {
            const nextStatus = e.target.value as "all" | TaskStatus;
            navigate({
              search: (prev) => ({
                ...prev,
                status: nextStatus === "all" ? undefined : nextStatus,
              }),
              replace: true,
            });
          }}
          className="sm:w-40"
        >
          <option value="all">All statuses</option>
          <option value="todo">To Do</option>
          <option value="in_progress">In Progress</option>
          <option value="done">Done</option>
        </Select>

        <Select
          aria-label="Filter by priority"
          value={priorityFilter}
          onChange={(e) => {
            const nextPriority = e.target.value as "all" | TaskPriority;
            navigate({
              search: (prev) => ({
                ...prev,
                priority: nextPriority === "all" ? undefined : nextPriority,
              }),
              replace: true,
            });
          }}
          className="sm:w-40"
        >
          <option value="all">All priorities</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
        </Select>
      </div>

      {tasksQuery.isLoading ? (
        <Card>
          <CardContent className="p-8 text-center text-sm text-muted-foreground">
            Loading tasks...
          </CardContent>
        </Card>
      ) : tasksQuery.isError ? (
        <Card>
          <CardContent className="p-6 text-center text-sm text-destructive">
            {tasksQuery.error instanceof Error
              ? tasksQuery.error.message
              : "Failed to load tasks."}
          </CardContent>
        </Card>
      ) : tasks.length === 0 ? (
        <Card>
          <CardContent className="space-y-3 p-10 text-center">
            <p className="font-medium">No tasks found</p>
            <p className="text-sm text-muted-foreground">
              {queryText || statusFilter !== "all" || priorityFilter !== "all"
                ? "Try clearing your filters or create a new task."
                : "Create your first task to test end-to-end writes to Aurora DSQL."}
            </p>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setEditingTask(null);
                setDialogOpen(true);
              }}
            >
              <Plus className="h-4 w-4" />
              Create task
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {tasks.map((task) => (
            <TaskCard
              key={task.id}
              task={task}
              isBusy={isMutating}
              onCycleStatus={(current, nextStatus) =>
                updateMutation.mutate({
                  id: current.id,
                  input: { status: nextStatus },
                })
              }
              onEdit={(selected) => {
                setEditingTask(selected);
                setDialogOpen(true);
              }}
              onDelete={(selected) => deleteMutation.mutate(selected.id)}
            />
          ))}
        </div>
      )}

      <TaskFormDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        initialTask={editingTask}
        onSubmit={handleFormSubmit}
        isPending={createMutation.isPending || updateMutation.isPending}
      />
    </div>
  );
}
