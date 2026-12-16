import { CheckCircle2, Circle, Clock, Pencil, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { TaskDto, TaskPriority, TaskStatus } from "@/lib/api-client";

interface TaskCardProps {
  task: TaskDto;
  onCycleStatus: (task: TaskDto, nextStatus: TaskStatus) => void;
  onEdit: (task: TaskDto) => void;
  onDelete: (task: TaskDto) => void;
  isBusy: boolean;
}

const NEXT_STATUS: Record<TaskStatus, TaskStatus> = {
  todo: "in_progress",
  in_progress: "done",
  done: "todo",
};

const STATUS_META: Record<
  TaskStatus,
  { label: string; variant: "secondary" | "info" | "success" }
> = {
  todo: { label: "To Do", variant: "secondary" },
  in_progress: { label: "In Progress", variant: "info" },
  done: { label: "Done", variant: "success" },
};

const PRIORITY_META: Record<
  TaskPriority,
  { label: string; variant: "outline" | "warning" | "danger" }
> = {
  low: { label: "Low", variant: "outline" },
  medium: { label: "Medium", variant: "warning" },
  high: { label: "High", variant: "danger" },
};

function StatusIcon({ status }: { status: TaskStatus }) {
  if (status === "done") {
    return <CheckCircle2 className="h-5 w-5 text-emerald-600" />;
  }
  if (status === "in_progress") {
    return <Clock className="h-5 w-5 text-sky-600" />;
  }
  return <Circle className="h-5 w-5 text-muted-foreground" />;
}

export function TaskCard({
  task,
  onCycleStatus,
  onEdit,
  onDelete,
  isBusy,
}: TaskCardProps) {
  const statusMeta = STATUS_META[task.status];
  const priorityMeta = PRIORITY_META[task.priority];
  const nextStatus = NEXT_STATUS[task.status];
  const formattedDate = new Date(task.updatedAt).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });

  return (
    <Card className="transition-colors hover:border-foreground/20">
      <CardContent className="flex items-start gap-3 p-4">
        <button
          type="button"
          onClick={() => onCycleStatus(task, nextStatus)}
          disabled={isBusy}
          title={`Mark as ${STATUS_META[nextStatus].label}`}
          aria-label={`Change status from ${statusMeta.label} to ${STATUS_META[nextStatus].label}`}
          className="mt-0.5 shrink-0 rounded-full p-0.5 transition-transform hover:scale-105 disabled:opacity-50 cursor-pointer"
        >
          <StatusIcon status={task.status} />
        </button>

        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h3
              className={`font-medium leading-snug ${
                task.status === "done"
                  ? "text-muted-foreground line-through"
                  : ""
              }`}
            >
              {task.title}
            </h3>
            <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
            <Badge variant={priorityMeta.variant}>
              {priorityMeta.label} priority
            </Badge>
          </div>

          {task.description ? (
            <p className="text-sm text-muted-foreground whitespace-pre-line">
              {task.description}
            </p>
          ) : null}

          <p className="text-xs text-muted-foreground">
            Updated {formattedDate}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => onEdit(task)}
            disabled={isBusy}
            aria-label={`Edit ${task.title}`}
          >
            <Pencil className="h-4 w-4" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => onDelete(task)}
            disabled={isBusy}
            aria-label={`Delete ${task.title}`}
            className="text-muted-foreground hover:text-destructive"
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
