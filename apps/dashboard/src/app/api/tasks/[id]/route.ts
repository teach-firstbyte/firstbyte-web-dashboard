import { after, NextResponse } from "next/server";
import { requireTaskAccessApi } from "@/lib/auth/requireTaskAccessApi";
import { parseJsonBody, parseOrThrow, toErrorResponse } from "@/server/http";
import { deleteTask, updateTask } from "@/server/tasks/mutations";
import { getTask } from "@/server/tasks/queries";
import { deliverRemindersForTask } from "@/server/tasks/reminders";
import { taskScopeSchema, updateTaskSchema } from "@/server/tasks/schema";
import { requireId } from "@/server/validation";

type RouteContext = { params: Promise<{ id: string }> };

/** ?scope=group: the change or delete goes to every copy in the task's group. */
function scopeOf(request: Request) {
  return parseOrThrow(
    taskScopeSchema,
    new URL(request.url).searchParams.get("scope") ?? undefined,
  );
}

/** One task. E-board members and super admins only. */
export async function GET(request: Request, { params }: RouteContext) {
  const { user, error } = await requireTaskAccessApi();
  if (error) return error;

  try {
    const { id } = await params;
    const task = await getTask(user, requireId(id, "task"));
    return NextResponse.json(task, { status: 200 });
  } catch (e) {
    return toErrorResponse(e, "GET /api/tasks/[id]", "Failed to get task");
  }
}

/**
 * Changes the fields provided. The owner may send `status` only; the creator
 * and super admins may send any field. Anything else is a 403.
 *
 * ?scope=group also writes the title, due date, notes, team and meeting to
 * every other copy in the task's group. Status and owner stay this copy's.
 */
export async function PATCH(request: Request, { params }: RouteContext) {
  const { user, error } = await requireTaskAccessApi();
  if (error) return error;

  try {
    const { id } = await params;
    const scope = scopeOf(request);
    const input = await parseJsonBody(request, updateTaskSchema);
    const { task, updatedIds } = await updateTask(
      user,
      requireId(id, "task"),
      input,
      scope,
    );
    // Any Slack DM about the change (reassigned, due date moved), sent after
    // the response. The hourly job sends it if this doesn't.
    after(async () => {
      for (const taskId of updatedIds) await deliverRemindersForTask(taskId);
    });
    return NextResponse.json(task, { status: 200 });
  } catch (e) {
    return toErrorResponse(e, "PATCH /api/tasks/[id]", "Failed to update task");
  }
}

/**
 * Deletes a task, or with ?scope=group every copy in its group. The creator
 * or a super admin only.
 */
export async function DELETE(request: Request, { params }: RouteContext) {
  const { user, error } = await requireTaskAccessApi();
  if (error) return error;

  try {
    const { id } = await params;
    const deleted = await deleteTask(
      user,
      requireId(id, "task"),
      scopeOf(request),
    );
    return NextResponse.json(deleted, { status: 200 });
  } catch (e) {
    return toErrorResponse(
      e,
      "DELETE /api/tasks/[id]",
      "Failed to delete task",
    );
  }
}
