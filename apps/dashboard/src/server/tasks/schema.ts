import { TaskStatus } from "@prisma/client";
import { z } from "zod";
import {
  dateOnlyField,
  idParam,
  nullableIdParam,
  nullableText,
} from "@/server/validation";

const taskStatus = z.enum(TaskStatus, {
  error: `Invalid status. Must be one of: ${Object.values(TaskStatus).join(", ")}`,
});

const REQUIRED = "title, ownerId, and dueDate are required";

// Long enough for any action item, short enough that a pasted paragraph is
// caught. The board shows the title on one line.
const title = z.string({ error: REQUIRED }).trim().min(1, REQUIRED).max(200);
const notes = nullableText.refine(
  (v) => v === null || v.length <= 5000,
  "notes must be 5000 characters or fewer",
);

/**
 * A new task. The creator is whoever is signed in, never a field: a body that
 * names its own creator could hand edit rights to someone else.
 */
export const createTaskSchema = z.object({
  title,
  ownerId: idParam,
  dueDate: dateOnlyField,
  status: taskStatus.default(TaskStatus.TODO),
  teamId: nullableIdParam,
  meetingId: nullableIdParam,
  notes,
});

export type CreateTaskInput = z.infer<typeof createTaskSchema>;

/** Which group option the people were picked from. See lib/tasks/groups.ts. */
const groupSource = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("all-eboard") }),
  z.object({ kind: z.literal("all-leads") }),
  z.object({ kind: z.literal("team"), teamId: idParam }),
]);

/**
 * One task for several people: each owner gets their own copy, and the copies
 * share a group. One owner makes an ordinary task.
 *
 * - `teamId`: a team for every copy, null for none, or "own" (the default)
 *   for each copy to take its owner's team, as a single task does.
 * - `source`: the option the people were picked from ("Events leads"). Only
 *   a hint for the group's label, which the server works out from the people.
 */
export const createTaskGroupSchema = z.object({
  title,
  ownerIds: z
    .array(idParam, { error: "ownerIds must be a list of ids" })
    .min(1, "Pick at least one owner")
    .max(100, "That's more people than are on the e-board"),
  dueDate: dateOnlyField,
  status: taskStatus.default(TaskStatus.TODO),
  teamId: z.union([z.literal("own"), idParam, z.null()]).default("own"),
  meetingId: nullableIdParam,
  notes,
  source: groupSource.nullish(),
});

export type CreateTaskGroupInput = z.infer<typeof createTaskGroupSchema>;

/**
 * ?scope= on PATCH and DELETE /api/tasks/[id]: "one" (the default) for this
 * task alone, "group" for every copy in its group.
 */
export const taskScopeSchema = z
  .enum(["one", "group"], { error: 'scope must be "one" or "group"' })
  .default("one");

export type TaskScope = z.infer<typeof taskScopeSchema>;

/**
 * Every field optional: a PATCH writes only what it is given. Which fields
 * the caller may send depends on who they are -- see canUpdateTaskFields.
 */
export const updateTaskSchema = z
  .object({
    title: z.string().trim().min(1, "title cannot be empty").max(200),
    ownerId: idParam,
    dueDate: dateOnlyField,
    status: taskStatus,
    teamId: nullableIdParam,
    meetingId: nullableIdParam,
    notes,
  })
  .partial()
  .refine(
    (v) => Object.keys(v).length > 0,
    "Provide at least one field to update",
  );

export type UpdateTaskInput = z.infer<typeof updateTaskSchema>;

/** GET /api/tasks filters. All optional. */
export const listTasksSchema = z.object({
  ownerId: idParam.optional(),
  // The tasks that came from one meeting, for its Action items section.
  meetingId: idParam.optional(),
  // A query string, so "false" arrives as text. Anything but "false" keeps
  // Done tasks in.
  includeDone: z
    .string()
    .optional()
    .transform((v) => v !== "false"),
});

export type ListTasksInput = z.infer<typeof listTasksSchema>;

/**
 * PUT /api/tasks/slack/[userId]. Only the type is checked here: the format
 * check is normalizeSlackMemberId's, in server/tasks/slack-links.ts, so the
 * message matches the setup form's.
 */
export const slackLinkSchema = z.object({
  slackUserId: z.string({ error: "slackUserId is required" }).max(64),
});

export type SlackLinkInput = z.infer<typeof slackLinkSchema>;

/**
 * PUT /api/tasks/summary: when the weekly summary goes out, Boston time. The
 * same ranges as isSummarySchedule (lib/tasks/weekly-summary.ts) and the
 * table's CHECKs.
 */
export const summaryScheduleSchema = z.object({
  day: z
    .number({ error: "day must be a number from 0 (Sunday) to 6 (Saturday)" })
    .int("day must be a whole number")
    .min(0, "day must be from 0 (Sunday) to 6 (Saturday)")
    .max(6, "day must be from 0 (Sunday) to 6 (Saturday)"),
  hour: z
    .number({ error: "hour must be a number from 0 to 23" })
    .int("hour must be a whole number")
    .min(0, "hour must be from 0 to 23")
    .max(23, "hour must be from 0 to 23"),
});

export type SummaryScheduleInput = z.infer<typeof summaryScheduleSchema>;
