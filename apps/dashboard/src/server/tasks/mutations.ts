import { MeetingType, type Prisma } from "@prisma/client";
import { prisma } from "@/server/db";
import { ServiceError } from "@/server/errors";
import type { Viewer } from "@/server/viewer";
import {
  canDeleteTask,
  canEditTask,
  canUpdateTaskFields,
  type TaskActor,
  type TaskParties,
} from "@/lib/auth/taskPolicy";
import { groupLabel } from "@/lib/tasks/groups";
import { ownerName, ownerTeamId } from "@/lib/tasks/owners";
import {
  assertTaskAccess,
  getTaskRow,
  isOnEboard,
  listTaskOwnerOptions,
  listTaskTeams,
  viewTaskRow,
  type TaskView,
} from "./queries";
import { planTaskEvents, recordEventReminders } from "./reminders";
import { taskRowArgs, type TaskRow } from "./select";
import type {
  CreateTaskGroupInput,
  CreateTaskInput,
  TaskScope,
  UpdateTaskInput,
} from "./schema";

type Tx = Prisma.TransactionClient;

// A group's copies are written in one transaction, a few queries each. The
// default 5s is tight for the whole e-board over a slow connection.
const GROUP_TX = { timeout: 20_000 };

/**
 * Creates a task. Any e-board member or super admin may, and they become its
 * creator, which is what later lets them edit or delete it.
 */
export async function createTask(
  viewer: Viewer,
  input: CreateTaskInput,
): Promise<TaskView> {
  const actor = await assertTaskAccess(viewer);

  await assertEligibleOwner(input.ownerId);
  await assertLinksExist(input);

  // The "assigned" DM is recorded with the task, so it can't be lost between
  // the two. The route sends it once the response has gone.
  const at = new Date();
  const { reminders } = planTaskEvents(null, input, viewer);
  const row = await prisma.$transaction(async (tx) => {
    const row = await tx.task.create({
      ...taskRowArgs,
      data: { ...input, createdById: viewer.id, remindersFrom: at },
    });
    await recordEventReminders(tx, {
      reminders,
      before: null,
      after: row,
      actor: viewer,
      at,
    });
    return row;
  });
  return viewTaskRow(row, actor);
}

/**
 * Gives one task to several people: each owner gets their own copy, with
 * their own status and reminders and the usual "assigned" DM, and the copies
 * share a group. One owner makes an ordinary task with no group.
 *
 * All or nothing: if anyone picked can't own a task, nothing is created and
 * the message names them. The group's label is worked out here from who was
 * picked (lib/tasks/groups.ts groupLabel), never taken from the browser.
 */
export async function createTasks(
  viewer: Viewer,
  input: CreateTaskGroupInput,
): Promise<TaskView[]> {
  const actor = await assertTaskAccess(viewer);
  const ownerIds = [...new Set(input.ownerIds)];

  // The same list the pickers offer, so "Events leads" means the same here.
  const [owners, teams] = await Promise.all([
    listTaskOwnerOptions(viewer),
    listTaskTeams(),
  ]);
  const byId = new Map(owners.map((o) => [o.id, o]));
  await assertAllEligible(ownerIds.filter((id) => !byId.has(id)));
  await assertLinksExist({
    teamId: typeof input.teamId === "number" ? input.teamId : null,
    meetingId: input.meetingId,
  });

  const label =
    ownerIds.length > 1
      ? groupLabel(
          ownerIds.map((id) => ({ id })),
          owners,
          teams,
          input.source,
        )
      : null;

  const at = new Date();
  const rows = await prisma.$transaction(async (tx) => {
    const group = label ? await tx.taskGroup.create({ data: { label } }) : null;
    const rows: TaskRow[] = [];
    // One at a time: each copy's DM is recorded against its own row.
    for (const ownerId of ownerIds) {
      const data = {
        title: input.title,
        ownerId,
        dueDate: input.dueDate,
        status: input.status,
        notes: input.notes,
        meetingId: input.meetingId,
        teamId:
          input.teamId === "own"
            ? ownerTeamId(byId.get(ownerId)!)
            : input.teamId,
        groupId: group?.id ?? null,
        createdById: viewer.id,
        remindersFrom: at,
      };
      const { reminders } = planTaskEvents(null, data, viewer);
      const row = await tx.task.create({ ...taskRowArgs, data });
      await recordEventReminders(tx, {
        reminders,
        before: null,
        after: row,
        actor: viewer,
        at,
      });
      rows.push(row);
    }
    return rows;
  }, GROUP_TX);
  return rows.map((row) => viewTaskRow(row, actor));
}

/**
 * The fields "apply to all" copies to the rest of a group. Never the status
 * (each person's own) or the owner (handing one copy over is about that copy).
 */
const SHARED_FIELDS = [
  "title",
  "dueDate",
  "notes",
  "teamId",
  "meetingId",
] as const satisfies readonly (keyof UpdateTaskInput)[];

function sharedPart(input: UpdateTaskInput): UpdateTaskInput {
  const out: Record<string, unknown> = {};
  for (const key of SHARED_FIELDS) {
    if (input[key] !== undefined) out[key] = input[key];
  }
  return out as UpdateTaskInput;
}

/**
 * Applies the fields a PATCH provided and leaves the rest alone.
 *
 * Who may send which fields is canUpdateTaskFields: the owner sends status
 * only; the creator and super admins send anything.
 */
export async function updateTask(
  viewer: Viewer,
  taskId: number,
  input: UpdateTaskInput,
  scope: TaskScope = "one",
): Promise<{ task: TaskView; updatedIds: number[] }> {
  const actor = await assertTaskAccess(viewer);
  const task = await getTaskRow(taskId);

  if (!canUpdateTaskFields(actor, task, Object.keys(input))) {
    throw new ServiceError("FORBIDDEN", refusal(actor, task));
  }

  // Leaving the owner as it is stays allowed even if they have since left the
  // e-board, so the creator can still fix a typo in the title.
  if (input.ownerId !== undefined && input.ownerId !== task.ownerId) {
    await assertEligibleOwner(input.ownerId);
  }
  await assertLinksExist(input);

  // "Apply to all": the shared fields go to every other copy in the group.
  const shared = sharedPart(input);
  const others =
    scope === "group" && task.groupId !== null && Object.keys(shared).length
      ? await prisma.task.findMany({
          ...taskRowArgs,
          where: { groupId: task.groupId, id: { not: taskId } },
        })
      : [];
  if (others.some((other) => !canEditTask(actor, other))) {
    throw new ServiceError(
      "FORBIDDEN",
      "Only the creator or a super admin can change every copy of this task.",
    );
  }

  const at = new Date();
  const row = await prisma.$transaction(async (tx) => {
    const row = await applyUpdate(tx, viewer, task, input, at);
    for (const other of others) {
      await applyUpdate(tx, viewer, other, shared, at);
    }
    return row;
  }, GROUP_TX);
  return {
    task: viewTaskRow(row, actor),
    updatedIds: [taskId, ...others.map((o) => o.id)],
  };
}

/**
 * Writes one task's change, with its Slack DMs about it
 * (lib/tasks/reminders.ts eventRemindersFor) recorded in the same
 * transaction. The route sends them once the response has gone. A new owner
 * or due date also restarts the scheduled reminders from now.
 */
async function applyUpdate(
  tx: Tx,
  viewer: Viewer,
  task: TaskRow,
  input: UpdateTaskInput,
  at: Date,
): Promise<TaskRow> {
  const { reminders, restartSchedule } = planTaskEvents(
    task,
    {
      status: input.status ?? task.status,
      dueDate: input.dueDate ?? task.dueDate,
      ownerId: input.ownerId ?? task.ownerId,
    },
    viewer,
  );
  const row = await tx.task.update({
    ...taskRowArgs,
    where: { id: task.id },
    data: restartSchedule ? { ...input, remindersFrom: at } : input,
  });
  await recordEventReminders(tx, {
    reminders,
    before: task,
    after: row,
    actor: viewer,
    at,
  });
  return row;
}

/**
 * Deletes a task, or with scope "group" every copy in its group. The creator
 * or a super admin only. Throws NOT_FOUND.
 */
export async function deleteTask(
  viewer: Viewer,
  taskId: number,
  scope: TaskScope = "one",
): Promise<{ id: number; deletedIds: number[] }> {
  const actor = await assertTaskAccess(viewer);
  const task = await getTaskRow(taskId);

  const targets =
    scope === "group" && task.groupId !== null
      ? await prisma.task.findMany({
          where: { groupId: task.groupId },
          select: { id: true, ownerId: true, createdById: true },
        })
      : [task];

  if (!targets.every((t) => canDeleteTask(actor, t))) {
    throw new ServiceError(
      "FORBIDDEN",
      targets.length > 1
        ? "Only the creator or a super admin can delete every copy of this task."
        : "Only the task's creator or a super admin can delete it.",
    );
  }

  const ids = targets.map((t) => t.id);
  await prisma.$transaction(async (tx) => {
    await tx.task.deleteMany({ where: { id: { in: ids } } });
    // A group with no copies left means nothing. One with some left stays.
    if (task.groupId !== null) {
      await tx.taskGroup.deleteMany({
        where: { id: task.groupId, tasks: { none: {} } },
      });
    }
  });
  return { id: taskId, deletedIds: ids };
}

/** The sentence for a refused update, so the owner learns what they *can* do. */
function refusal(actor: TaskActor, task: TaskParties): string {
  return actor.id === task.ownerId
    ? "As the owner you can change the status. Ask the creator or a super admin to change anything else."
    : "Only the task's owner can change its status, and only its creator or a super admin can change anything else.";
}

/**
 * Refuses a group whose list has anyone who can't own a task, naming them so
 * the person picking knows whose chip to take off. Throws INVALID.
 */
async function assertAllEligible(ineligibleIds: number[]) {
  if (ineligibleIds.length === 0) return;
  const people = await prisma.user.findMany({
    where: { id: { in: ineligibleIds } },
    select: { name: true, preferredName: true },
  });
  const names = people.map(ownerName);
  const who =
    names.length === 0
      ? "Someone picked"
      : names.length === 1
        ? names[0]
        : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  throw new ServiceError(
    "INVALID",
    `${who} ${names.length > 1 ? "aren't" : "isn't"} an approved e-board member, so nothing was added. Remove them and try again.`,
  );
}

/** A task's owner must be on the e-board. Throws INVALID. */
async function assertEligibleOwner(userId: number) {
  if (!(await isOnEboard(userId))) {
    throw new ServiceError(
      "INVALID",
      "The owner must be an approved e-board member.",
    );
  }
}

/**
 * Checked up front so a bad id is a 400 with a sentence, rather than a P2003
 * foreign-key violation surfacing as "Failed to create task".
 */
async function assertLinksExist(input: {
  teamId?: number | null;
  meetingId?: number | null;
}) {
  if (input.teamId != null) {
    const team = await prisma.team.findUnique({
      where: { id: input.teamId },
      select: { id: true },
    });
    if (!team) throw new ServiceError("INVALID", "That team does not exist");
  }

  if (input.meetingId != null) {
    const meeting = await prisma.meeting.findUnique({
      where: { id: input.meetingId },
      select: { type: true },
    });
    if (!meeting) {
      throw new ServiceError("INVALID", "That meeting does not exist");
    }
    if (meeting.type !== MeetingType.EBOARD_MEETING) {
      throw new ServiceError(
        "INVALID",
        "A task can only link to an e-board meeting.",
      );
    }
  }
}
