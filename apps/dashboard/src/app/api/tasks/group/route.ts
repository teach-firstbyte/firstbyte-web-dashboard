import { after, NextResponse } from "next/server";
import { requireTaskAccessApi } from "@/lib/auth/requireTaskAccessApi";
import { parseJsonBody, toErrorResponse } from "@/server/http";
import { createTasks } from "@/server/tasks/mutations";
import { deliverRemindersForTask } from "@/server/tasks/reminders";
import { createTaskGroupSchema } from "@/server/tasks/schema";

/**
 * Gives one task to several people: each owner gets their own copy, and the
 * copies share a group ("Events leads · 5 of 8 done" on the board). One owner
 * makes an ordinary task. All or nothing. Answers with every task created.
 *
 * Body: { title, ownerIds: number[], dueDate: "YYYY-MM-DD", status?,
 *         teamId?: number | null | "own", meetingId?, notes?,
 *         source?: { kind: "all-eboard" | "all-leads" } | { kind: "team", teamId } }
 */
export async function POST(request: Request): Promise<NextResponse> {
  const { user, error } = await requireTaskAccessApi();
  if (error) return error;

  try {
    const input = await parseJsonBody(request, createTaskGroupSchema);
    const tasks = await createTasks(user, input);
    // Each owner's "assigned" Slack DM, after the response. The hourly job
    // sends any this doesn't.
    after(async () => {
      for (const task of tasks) await deliverRemindersForTask(task.id);
    });
    return NextResponse.json(tasks, { status: 201 });
  } catch (e) {
    return toErrorResponse(e, "POST /api/tasks/group", "Failed to add tasks");
  }
}
