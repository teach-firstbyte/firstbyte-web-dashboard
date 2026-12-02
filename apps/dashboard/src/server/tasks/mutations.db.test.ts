import {
  AccountStatus,
  Role,
  TaskStatus,
  TeamJoinPolicy,
  TeamRole,
  type User,
} from "@prisma/client";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { prisma } from "@/server/db";
import { asViewer, type Viewer } from "@/server/viewer";
import { createTasks, deleteTask, updateTask } from "./mutations";

let nextEmail = 0;

function makeUser(name: string, role: Role = Role.NORTHEASTERN_STUDENT) {
  nextEmail += 1;
  return prisma.user.create({
    data: {
      email: `task-${nextEmail}-${Date.now()}@test.invalid`,
      name,
      role,
      status: AccountStatus.APPROVED,
    },
  });
}

const due = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

/**
 * The e-board: Maya (leads nothing), John and Jane (Events co-leads), and
 * Jack (Brand lead). Pat is an Events lead who isn't on the e-board, so can't
 * own a task. Created once: "All e-board" means everyone on it.
 */
let maya: User, john: User, jane: User, jack: User, pat: User;
let events: { id: number }, brand: { id: number };
let mayaViewer: Viewer, johnViewer: Viewer;

beforeAll(async () => {
  const eboard = await prisma.team.create({
    data: { name: "E-Board", joinPolicy: TeamJoinPolicy.INVITE_ONLY },
  });
  events = await prisma.team.create({ data: { name: "Events" } });
  brand = await prisma.team.create({ data: { name: "Brand" } });
  [maya, john, jane, jack, pat] = await Promise.all([
    makeUser("Maya Okafor"),
    makeUser("John Roe"),
    makeUser("Jane Doe"),
    makeUser("Jack Hill"),
    makeUser("Pat Lee"),
  ]);
  await prisma.teamMember.createMany({
    data: [
      ...[maya, john, jane, jack].map((u) => ({
        userId: u.id,
        teamId: eboard.id,
      })),
      { userId: john.id, teamId: events.id, role: TeamRole.LEAD },
      { userId: jane.id, teamId: events.id, role: TeamRole.LEAD },
      { userId: pat.id, teamId: events.id, role: TeamRole.LEAD },
      { userId: jack.id, teamId: brand.id, role: TeamRole.LEAD },
    ],
  });
  mayaViewer = asViewer(maya);
  johnViewer = asViewer(john);
});

afterAll(() => prisma.$disconnect());

const base = {
  title: "Prep slides for the GBM",
  dueDate: due("2026-12-11"),
  status: TaskStatus.TODO,
  meetingId: null,
  notes: null,
};

describe("createTasks", () => {
  test("a team's leads each get a copy, grouped and labelled", async () => {
    const tasks = await createTasks(mayaViewer, {
      ...base,
      ownerIds: [john.id, jane.id],
      teamId: events.id,
      source: { kind: "team", teamId: events.id },
    });

    expect(tasks.map((t) => t.ownerId).sort()).toEqual(
      [john.id, jane.id].sort(),
    );
    expect(new Set(tasks.map((t) => t.groupId)).size).toBe(1);
    expect(tasks[0].group?.label).toBe("Events leads");
    expect(tasks.every((t) => t.teamId === events.id)).toBe(true);
    expect(tasks.every((t) => t.createdById === maya.id)).toBe(true);

    // Each owner's own "assigned" DM, as if the task were made alone.
    const assigned = await prisma.taskReminder.findMany({
      where: { taskId: { in: tasks.map((t) => t.id) }, kind: "ASSIGNED" },
    });
    expect(assigned.map((r) => r.recipientId).sort()).toEqual(
      [john.id, jane.id].sort(),
    );
  });

  test("the label comes from who was picked, not the hint", async () => {
    const tasks = await createTasks(mayaViewer, {
      ...base,
      ownerIds: [john.id, jack.id],
      teamId: "own",
      // Claims Events, but Jack isn't an Events lead.
      source: { kind: "team", teamId: events.id },
    });
    expect(tasks[0].group?.label).toBe("Shared");
    // "own": each copy takes its owner's team.
    const teamOf = new Map(tasks.map((t) => [t.ownerId, t.teamId]));
    expect(teamOf.get(john.id)).toBe(events.id);
    expect(teamOf.get(jack.id)).toBe(brand.id);
  });

  test("the whole e-board is labelled as such", async () => {
    const tasks = await createTasks(mayaViewer, {
      ...base,
      ownerIds: [maya.id, john.id, jane.id, jack.id],
      teamId: "own",
      source: { kind: "all-eboard" },
    });
    expect(tasks).toHaveLength(4);
    expect(tasks[0].group?.label).toBe("All e-board");
    // Maya leads nothing, so her copy has no team.
    expect(tasks.find((t) => t.ownerId === maya.id)?.teamId).toBeNull();
  });

  test("one owner makes an ordinary task with no group", async () => {
    const [task] = await createTasks(mayaViewer, {
      ...base,
      ownerIds: [jack.id, jack.id],
      teamId: "own",
      source: null,
    });
    expect(task.groupId).toBeNull();
    expect(task.teamId).toBe(brand.id);
  });

  test("anyone off the e-board stops the whole thing, by name", async () => {
    const before = await prisma.task.count();
    await expect(
      createTasks(mayaViewer, {
        ...base,
        ownerIds: [john.id, pat.id],
        teamId: events.id,
        source: null,
      }),
    ).rejects.toMatchObject({
      code: "INVALID",
      message: expect.stringContaining("Pat Lee"),
    });
    expect(await prisma.task.count()).toBe(before);
  });
});

/** A fresh Events-leads group made by Maya. */
async function eventsGroup() {
  const tasks = await createTasks(mayaViewer, {
    ...base,
    ownerIds: [john.id, jane.id],
    teamId: events.id,
    source: { kind: "team", teamId: events.id },
  });
  const mine = tasks.find((t) => t.ownerId === john.id)!;
  const theirs = tasks.find((t) => t.ownerId === jane.id)!;
  return { mine, theirs, groupId: mine.groupId! };
}

describe("updateTask with a group", () => {
  test("apply to all moves every due date, and no one's status", async () => {
    const { mine, theirs } = await eventsGroup();
    await updateTask(johnViewer, mine.id, { status: TaskStatus.DONE });

    const { updatedIds } = await updateTask(
      mayaViewer,
      theirs.id,
      { dueDate: due("2026-12-18"), status: TaskStatus.IN_PROGRESS },
      "group",
    );

    expect(updatedIds.sort()).toEqual([mine.id, theirs.id].sort());
    const rows = await prisma.task.findMany({
      where: { id: { in: [mine.id, theirs.id] } },
    });
    const byId = new Map(rows.map((r) => [r.id, r]));
    expect(byId.get(mine.id)?.dueDate).toEqual(due("2026-12-18"));
    expect(byId.get(theirs.id)?.dueDate).toEqual(due("2026-12-18"));
    // The status went to the copy being edited only.
    expect(byId.get(mine.id)?.status).toBe(TaskStatus.DONE);
    expect(byId.get(theirs.id)?.status).toBe(TaskStatus.IN_PROGRESS);
  });

  test("just this one leaves the others alone", async () => {
    const { mine, theirs } = await eventsGroup();
    await updateTask(mayaViewer, theirs.id, { title: "Only Jane's" }, "one");
    const other = await prisma.task.findUniqueOrThrow({
      where: { id: mine.id },
    });
    expect(other.title).toBe(base.title);
  });

  test("a copy handed to someone else stays in the group", async () => {
    const { theirs, groupId } = await eventsGroup();
    const { task } = await updateTask(mayaViewer, theirs.id, {
      ownerId: jack.id,
    });
    expect(task.ownerId).toBe(jack.id);
    expect(task.groupId).toBe(groupId);
  });

  test("an owner can't change every copy", async () => {
    const { mine } = await eventsGroup();
    await expect(
      updateTask(johnViewer, mine.id, { title: "Mine now" }, "group"),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("deleteTask with a group", () => {
  test("delete all removes every copy and the group", async () => {
    const { mine, theirs, groupId } = await eventsGroup();
    const { deletedIds } = await deleteTask(mayaViewer, mine.id, "group");
    expect(deletedIds.sort()).toEqual([mine.id, theirs.id].sort());
    expect(await prisma.task.count({ where: { id: { in: deletedIds } } })).toBe(
      0,
    );
    expect(await prisma.taskGroup.count({ where: { id: groupId } })).toBe(0);
  });

  test("just this one keeps the rest of the group", async () => {
    const { mine, theirs, groupId } = await eventsGroup();
    await deleteTask(mayaViewer, mine.id, "one");
    const left = await prisma.task.findUniqueOrThrow({
      where: { id: theirs.id },
    });
    expect(left.groupId).toBe(groupId);
  });

  test("an owner can't delete the group", async () => {
    const { mine } = await eventsGroup();
    await expect(
      deleteTask(johnViewer, mine.id, "group"),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
