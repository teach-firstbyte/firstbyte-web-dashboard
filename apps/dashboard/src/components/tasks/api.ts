import { withBasePath } from "@/lib/paths";
import type { TaskStatusValue } from "@/lib/enums";
import type { GroupSource } from "@/lib/tasks/groups";

// The board's calls to /api/tasks. Each throws an Error carrying the server's
// own sentence (the API answers 400/403 with { error }), so a refusal reads
// the same in a toast as the rule that caused it.

/** The body POST /api/tasks takes. */
export type TaskInput = {
  title: string;
  ownerId: number;
  dueDate: string;
  status: TaskStatusValue;
  teamId: number | null;
  meetingId: number | null;
  notes: string | null;
};

/**
 * The body POST /api/tasks/group takes: one task for each owner, sharing a
 * group when there's more than one. `teamId` "own" gives each copy its
 * owner's team.
 */
export type TaskGroupInput = Omit<TaskInput, "ownerId" | "teamId"> & {
  ownerIds: number[];
  teamId: number | null | "own";
  source: GroupSource | null;
};

/** "group" sends an edit or delete to every copy in the task's group. */
export type TaskScope = "one" | "group";

const scoped = (path: string, scope: TaskScope) =>
  scope === "group" ? `${path}?scope=group` : path;

async function send(
  path: string,
  method: "POST" | "PATCH" | "DELETE",
  body: unknown,
  fallback: string,
) {
  const res = await fetch(withBasePath(path), {
    method,
    headers:
      body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw new Error(data?.error ?? fallback);
  }
  return res;
}

export function createTask(input: TaskInput) {
  return send("/api/tasks", "POST", input, "That task could not be added.");
}

/** One copy per owner. Answers with how many tasks were added. */
export async function createTasks(input: TaskGroupInput): Promise<number> {
  const res = await send(
    "/api/tasks/group",
    "POST",
    input,
    input.ownerIds.length > 1
      ? "Those tasks could not be added."
      : "That task could not be added.",
  );
  const tasks = (await res.json().catch(() => [])) as unknown[];
  return tasks.length;
}

/** A partial update. The owner may send `status` alone. */
export function updateTask(
  id: number,
  changes: Partial<TaskInput>,
  scope: TaskScope = "one",
) {
  return send(
    scoped(`/api/tasks/${id}`, scope),
    "PATCH",
    changes,
    "That change didn't save.",
  );
}

export function deleteTask(id: number, scope: TaskScope = "one") {
  return send(
    scoped(`/api/tasks/${id}`, scope),
    "DELETE",
    undefined,
    scope === "group"
      ? "Those tasks could not be deleted."
      : "That task could not be deleted.",
  );
}
