"use client";

import * as React from "react";
import { UsersIcon } from "lucide-react";

import { PersonAvatar } from "@/components/common/PersonAvatar";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatDueLong } from "@/lib/tasks/board";
import {
  progressText,
  SHARED_LABEL,
  type GroupProgress,
} from "@/lib/tasks/groups";
import { cn } from "@/lib/utils";
import { TaskStatusPill } from "./TaskStatusControl";
import { personName, type BoardTask } from "./types";

/** "the Events leads", "the whole e-board", "all team leads", "5 people". */
export function givenTo(group: { label: string; total: number }): string {
  switch (group.label) {
    case SHARED_LABEL:
      return `${group.total} people`;
    case "All e-board":
      return "the whole e-board";
    case "All team leads":
      return "all team leads";
    default:
      return `the ${group.label}`;
  }
}

/** One group's copies, as the board and the panel get them. */
export type TaskGroupView = GroupProgress<BoardTask>;

/**
 * Everyone who got a copy of a group's task, and where each is: done ones
 * last, then by name. `currentId` marks the copy being looked at.
 */
export function GroupStatusList({
  group,
  currentId,
}: {
  group: TaskGroupView;
  currentId?: number;
}) {
  const rows = [...group.tasks].sort(
    (a, b) =>
      Number(a.status === "DONE") - Number(b.status === "DONE") ||
      personName(a.owner).localeCompare(personName(b.owner)),
  );
  // Copies only differ in due date after one was changed on its own.
  const mixedDue = new Set(group.tasks.map((t) => t.dueDate)).size > 1;

  return (
    <ul className="divide-y rounded-xl border">
      {rows.map((t) => (
        <li
          key={t.id}
          className={cn(
            "flex min-w-0 items-center gap-2.5 px-3 py-2 text-sm",
            t.id === currentId && "bg-muted/60",
          )}
        >
          <PersonAvatar name={personName(t.owner)} size="sm" />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">
              {personName(t.owner)}
              {t.id === currentId && (
                <span className="font-normal text-muted-foreground">
                  {" "}
                  (this copy)
                </span>
              )}
            </span>
            {mixedDue && (
              <span className="block text-xs text-muted-foreground">
                Due {formatDueLong(t.dueDate)}
              </span>
            )}
          </span>
          <TaskStatusPill status={t.status} />
        </li>
      ))}
    </ul>
  );
}

/**
 * "Events leads · 5 of 8 done" on a copy's row or card. Clicking it shows
 * everyone's status.
 */
export function GroupChip({
  group,
  className,
}: {
  group: TaskGroupView;
  className?: string;
}) {
  const [open, setOpen] = React.useState(false);
  const title = group.tasks[0]?.title ?? "Task";

  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className={cn(
          "inline-flex w-fit shrink-0 cursor-pointer items-center gap-1 rounded-full border border-transparent bg-primary/12 px-2 py-0.5 text-xs font-medium whitespace-nowrap text-primary outline-none hover:bg-primary/20 focus-visible:ring-[3px] focus-visible:ring-ring/50",
          className,
        )}
      >
        <UsersIcon aria-hidden="true" className="size-3" />
        {progressText(group)}
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[85vh] grid-rows-[auto_minmax(0,1fr)]">
          <DialogHeader>
            <DialogTitle className="pr-6 [overflow-wrap:anywhere]">
              {title}
            </DialogTitle>
            <DialogDescription>
              Given to {givenTo(group)}, each with their own copy. {group.done}{" "}
              of {group.total} done.
            </DialogDescription>
          </DialogHeader>
          <div className="min-h-0 overflow-y-auto">
            <GroupStatusList group={group} />
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
