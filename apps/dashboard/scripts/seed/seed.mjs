/**
 * Fills the local or preview database with a realistic club, from scratch.
 *
 *   npm run db:seed:local      the local Supabase stack
 *   npm run db:seed:preview    the shared preview project
 *   npm run db:reset:preview   wipe + migrate + this, in one go
 *
 * What it makes:
 *   - the teams and the real officers, from supabase/seed/officers.json
 *     (git-ignored; officers.example.json shows the shape)
 *   - 50 made-up members on @firstbyte.test, in every approval state
 *   - one semester of meetings: 7 weeks back and 7 weeks ahead of this week.
 *     Each team meets weekly, E-Board weekly, and the club every other week.
 *     Past meetings are closed with Present / Absent / Excused records, as
 *     closing attendance would leave them. Future ones have no records.
 *   - four test logins (admin, officer, member, pending) whose passwords come
 *     from TEST_*_PASSWORD (supabase/seed/.env.test-accounts locally, the
 *     PREVIEW_TEST_ACCOUNTS secret on GitHub)
 *   - a fake e-board of 8 for testing the task board's Slack reminders (see
 *     FAKE_EBOARD). They get logins too, but only when TEST_EBOARD_PASSWORD
 *     is set. All but one are linked to their Slack sandbox accounts.
 *   - e-board tasks at every reminder stage (see seedTasks), so the next run
 *     of the reminder job after 9am Boston time sends a few real DMs
 *   - a full board of demo tasks for everyone on the e-board, including the
 *     real officers and the test admin and officer (see seedDemoTasks). They
 *     never trigger a reminder on the day of the seed.
 *
 * Re-runnable: it empties every app table first and restarts the ids, and
 * random choices come from a fixed seed, so each run gives the same club.
 * Dates are relative to the day it runs, so there is always recent history.
 *
 * Login accounts in auth.users are left alone, except the test logins, which
 * are created or have their password reset. A public.users row is
 * matched to its login by email alone, the same way syncUserToDb in
 * src/lib/auth/sync-user.ts does it, so a real officer who signs up on preview
 * with their email lands on their seeded row.
 *
 * SEED_SKIP_LOGINS=1 seeds the app tables only and leaves every login alone:
 * the test logins keep their passwords, and no Supabase secret key is needed.
 * Existing logins still find their seeded rows by email.
 *
 * Refuses to run against anything but the local stack or the preview project.
 */
import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import { createClient } from "@supabase/supabase-js";
import { assertSafeTarget, run } from "./guard.mjs";

const OFFICERS_FILE =
  process.env.SEED_OFFICERS_FILE ?? "supabase/seed/officers.json";

const TEST_ACCOUNTS = [
  { key: "ADMIN", email: "test-admin@firstbyte.test", name: "Test Admin" },
  {
    key: "OFFICER",
    email: "test-officer@firstbyte.test",
    name: "Test Officer",
  },
  { key: "MEMBER", email: "test-member@firstbyte.test", name: "Test Member" },
  {
    key: "PENDING",
    email: "test-pending@firstbyte.test",
    name: "Test Pending",
  },
];

/**
 * A made-up e-board for testing the e-board task board and its Slack
 * reminders (issue 141). They are the sample people in the mockup
 * (docs/superpowers/specs/2026-11-18-eboard-task-board-mockup.html), and
 * each one has a real account in the FirstByte Slack Dev Sandbox, so the
 * Tasks bot can DM them. slackUserId is that account's member ID, and the seed
 * links each of them on Slack setup, except anyone with `linkSlack: false`,
 * who shows "Not connected to Slack". Only Maya, Daniel and Jordan have joined
 * the sandbox; DMs to the others fail, which shows "Reminder not delivered".
 * Who they are, and how to recreate them in Slack, is in
 * docs/superpowers/2026-11-18-fake-eboard-users.md.
 *
 * `leads` is the name of the team they lead, as in officers.json. Everyone is
 * on the invite-only E-Board team, and the president is its lead.
 */
const FAKE_EBOARD = [
  {
    name: "Maya Okafor",
    title: "President",
    email: "maya.okafor@firstbyte.test",
    role: "SUPER_ADMIN",
    eboardRole: "LEAD",
    slackUserId: "U0CK0SKF78E",
  },
  {
    name: "Daniel Reyes",
    title: "Vice president",
    email: "daniel.reyes@firstbyte.test",
    role: "SUPER_ADMIN",
    slackUserId: "U0CKX75N8L8",
  },
  {
    name: "Sam Patel",
    title: "Website lead",
    email: "sam.patel@firstbyte.test",
    role: "SUPER_ADMIN",
    leads: "Website",
    slackUserId: "U0CK4NBB317",
  },
  {
    name: "Priya Nair",
    title: "Events lead",
    email: "priya.nair@firstbyte.test",
    role: "NORTHEASTERN_ADMIN",
    leads: "Events",
    slackUserId: "U0CK2L2HN3U",
  },
  {
    name: "Jordan Lee",
    title: "CS Curricula lead",
    email: "jordan.lee@firstbyte.test",
    role: "NORTHEASTERN_ADMIN",
    leads: "CS Curricula",
    slackUserId: "U0CK0SGRKML",
  },
  {
    name: "Alex Kim",
    title: "STEM Curricula lead",
    email: "alex.kim@firstbyte.test",
    role: "NORTHEASTERN_ADMIN",
    leads: "STEM Curricula",
    slackUserId: "U0CK2L2T75G",
  },
  {
    name: "Riley Chen",
    title: "Brand and Marketing lead",
    email: "riley.chen@firstbyte.test",
    role: "NORTHEASTERN_ADMIN",
    leads: "Brand and Marketing",
    slackUserId: "U0CKX75UZ9N",
  },
  {
    name: "Taylor Brooks",
    title: "Treasurer",
    email: "taylor.brooks@firstbyte.test",
    role: "NORTHEASTERN_ADMIN",
    slackUserId: "U0CJWJUCYRH",
    linkSlack: false,
  },
];

const FIRST = [
  "Aisha",
  "Ben",
  "Carmen",
  "Dev",
  "Elena",
  "Femi",
  "Grace",
  "Hiro",
  "Isabel",
  "Jamal",
  "Kira",
  "Liam",
  "Maya",
  "Noah",
  "Olivia",
  "Pranav",
  "Quinn",
  "Rosa",
  "Sami",
  "Tara",
  "Uma",
  "Victor",
  "Wen",
  "Ximena",
  "Yusuf",
  "Zoe",
  "Arjun",
  "Bianca",
  "Chen",
  "Diego",
  "Emma",
  "Farah",
  "Gabe",
  "Hana",
  "Ivan",
  "Jade",
  "Kofi",
  "Lena",
  "Marco",
  "Nia",
  "Omar",
  "Priya",
  "Ravi",
  "Sofia",
  "Theo",
  "Valeria",
  "Will",
  "Yara",
  "Zain",
  "Ana",
];
const LAST = [
  "Adams",
  "Bose",
  "Castillo",
  "Duong",
  "Eze",
  "Fischer",
  "Garcia",
  "Huang",
  "Ibrahim",
  "Jensen",
  "Kim",
  "Lopez",
  "Mehta",
  "Nguyen",
  "Okafor",
  "Park",
  "Quinto",
  "Reyes",
  "Silva",
  "Tanaka",
  "Usman",
  "Vargas",
  "Wu",
  "Xu",
  "Yilmaz",
  "Zhou",
  "Ali",
  "Brown",
  "Cruz",
  "Das",
  "Evans",
  "Flores",
  "Gupta",
  "Hughes",
  "Iyer",
  "Jones",
  "Khan",
  "Lee",
  "Moreno",
  "Novak",
  "Ortiz",
  "Patel",
  "Rossi",
  "Shah",
  "Torres",
  "Ueda",
  "Vu",
  "Walsh",
  "Young",
  "Zhang",
];
const MAJORS = [
  "Computer Science",
  "Data Science",
  "Bioengineering",
  "Mathematics",
  "Cybersecurity",
  "Mechanical Engineering",
  "Psychology",
  "Business",
  "Computer Engineering",
  "Biology",
];
const PRONOUNS = ["she/her", "he/him", "they/them", null, null];
const LOCATIONS = [
  "Richards Hall 235",
  "Snell Library 090",
  "Curry Student Center 333",
  "West Village H 108",
  "Ryder Hall 161",
];
const EXCUSES = [
  "Midterm that evening",
  "Sick",
  "Co-op interview",
  "Family event",
  "Lab ran late",
  null,
];
const COMMENTS = [
  "Great session, very hands-on.",
  "Could use more time for questions.",
  "Loved the activity.",
  "Room was a bit crowded.",
  "Clear and well paced.",
];
const CATEGORIES = ["CONTENT", "LOGISTICS", "ENGAGEMENT", "OVERALL"];

/** Small seeded random number generator (mulberry32), so every run matches. */
function rng(seed) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const random = rng(20261016);
const pick = (list) => list[Math.floor(random() * list.length)];
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

function readOfficers() {
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(OFFICERS_FILE, "utf8"));
  } catch {
    throw new Error(
      `Could not read ${OFFICERS_FILE}. Copy supabase/seed/officers.example.json to supabase/seed/officers.json and fill it in.`,
    );
  }
  const { teams, officers } = parsed;
  if (!Array.isArray(teams) || !Array.isArray(officers)) {
    throw new Error(`${OFFICERS_FILE} needs a "teams" and an "officers" list.`);
  }
  const names = new Set(teams.map((t) => t.name));
  for (const o of officers) {
    for (const m of o.teams ?? []) {
      if (!names.has(m.team)) {
        throw new Error(
          `Officer ${o.name} is on "${m.team}", which is not in "teams".`,
        );
      }
    }
  }
  return { teams, officers };
}

function readPasswords() {
  return TEST_ACCOUNTS.map((a) => {
    const password = process.env[`TEST_${a.key}_PASSWORD`];
    if (!password || password.length < 6) {
      throw new Error(
        `TEST_${a.key}_PASSWORD is missing or shorter than 6 characters. See supabase/seed/.env.test-accounts.example.`,
      );
    }
    return { ...a, password };
  });
}

/** The fake e-board's logins, all with one password, or none if it's unset. */
function readEboardLogins() {
  const password = process.env.TEST_EBOARD_PASSWORD;
  if (!password) return [];
  if (password.length < 6) {
    throw new Error(
      "TEST_EBOARD_PASSWORD is shorter than 6 characters. See supabase/seed/.env.test-accounts.example.",
    );
  }
  return FAKE_EBOARD.map((p) => ({ email: p.email, name: p.name, password }));
}

/** Monday 00:00 UTC of the current week. */
function startOfWeek(now) {
  const d = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.getTime();
}

run(async () => {
  const supabaseUrl =
    process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!process.env.SUPABASE_URL && supabaseUrl)
    process.env.SUPABASE_URL = supabaseUrl;
  const target = assertSafeTarget([
    "DATABASE_URL",
    "DIRECT_URL",
    "SUPABASE_URL",
  ]);
  const skipLogins = process.env.SEED_SKIP_LOGINS === "1";
  if (!skipLogins && (!supabaseUrl || !process.env.SUPABASE_SECRET_KEY)) {
    throw new Error(
      "SUPABASE_URL and SUPABASE_SECRET_KEY must be set to create the test logins (or set SEED_SKIP_LOGINS=1).",
    );
  }

  const { teams, officers } = readOfficers();
  const testAccounts = skipLogins
    ? []
    : [...readPasswords(), ...readEboardLogins()];
  const now = new Date();

  const prisma = new PrismaClient({
    datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL,
  });

  console.log(`Seeding the ${target} database.`);
  try {
    const summary = await prisma.$transaction(
      (tx) => seedDatabase(tx, { teams, officers, now }),
      { timeout: 120_000, maxWait: 20_000 },
    );
    for (const [what, count] of Object.entries(summary)) {
      console.log(`  ${what}: ${count}`);
    }
  } finally {
    await prisma.$disconnect();
  }

  if (skipLogins) {
    console.log("✔ Seeded. Logins left as they were (SEED_SKIP_LOGINS=1).");
    return;
  }
  await upsertTestLogins(
    supabaseUrl,
    process.env.SUPABASE_SECRET_KEY,
    testAccounts,
  );
  console.log("✔ Seeded. Test logins:");
  for (const a of testAccounts) console.log(`  ${a.email}`);
  if (!process.env.TEST_EBOARD_PASSWORD) {
    console.log(
      "  (The fake e-board has no logins. Set TEST_EBOARD_PASSWORD to add them.)",
    );
  }
});

async function seedDatabase(tx, { teams, officers, now }) {
  await tx.$executeRawUnsafe(
    `TRUNCATE public.feedback, public.attendance, public.meetings,
       public.team_members, public.users, public.teams RESTART IDENTITY CASCADE`,
  );

  // --- Teams --------------------------------------------------------------
  const teamRows = await tx.team.createManyAndReturn({
    data: teams.map((t) => ({
      name: t.name,
      description: t.description ?? null,
      joinPolicy: t.joinPolicy ?? "OPEN",
    })),
  });
  const teamId = Object.fromEntries(teamRows.map((t) => [t.name, t.id]));
  const openTeams = teamRows.filter((t) => t.joinPolicy === "OPEN");
  const inviteOnly = teamRows.find((t) => t.joinPolicy === "INVITE_ONLY");

  // --- Officers -----------------------------------------------------------
  const officerRows = await tx.user.createManyAndReturn({
    data: officers.map((o) => ({
      email: o.email.toLowerCase(),
      name: o.name,
      role: o.role,
      status: "APPROVED",
    })),
  });
  const approver =
    officerRows.find((o) => o.role === "SUPER_ADMIN") ?? officerRows[0];

  // --- Test logins' rows --------------------------------------------------
  const [admin, officer, member, pending] = await tx.user.createManyAndReturn({
    data: [
      {
        email: TEST_ACCOUNTS[0].email,
        name: TEST_ACCOUNTS[0].name,
        role: "SUPER_ADMIN",
        status: "APPROVED",
      },
      {
        email: TEST_ACCOUNTS[1].email,
        name: TEST_ACCOUNTS[1].name,
        role: "NORTHEASTERN_ADMIN",
        status: "APPROVED",
      },
      {
        email: TEST_ACCOUNTS[2].email,
        name: TEST_ACCOUNTS[2].name,
        status: "APPROVED",
        preferredName: "Member",
        gradYear: 2029,
        major: "Data Science",
        submittedAt: new Date(now.getTime() - 60 * DAY),
        decidedAt: new Date(now.getTime() - 59 * DAY),
        decidedById: approver?.id ?? null,
      },
      {
        email: TEST_ACCOUNTS[3].email,
        name: TEST_ACCOUNTS[3].name,
        status: "PENDING",
        gradYear: 2030,
        major: "Computer Science",
        submittedAt: new Date(now.getTime() - DAY),
      },
    ],
  });

  // --- Fake e-board ------------------------------------------------------
  const eboardRows = await tx.user.createManyAndReturn({
    data: FAKE_EBOARD.map((p) => ({
      email: p.email,
      name: p.name,
      role: p.role,
      status: "APPROVED",
    })),
  });

  // --- Made-up members ----------------------------------------------------
  // 38 approved, 6 waiting for review, 3 still onboarding, 2 denied, 1 deleted.
  const statusFor = (i) =>
    i < 38
      ? "APPROVED"
      : i < 44
        ? "PENDING"
        : i < 47
          ? "ONBOARDING"
          : i < 49
            ? "DENIED"
            : "DELETED";
  const memberData = FIRST.map((first, i) => {
    const last = LAST[i];
    const status = statusFor(i);
    const submittedAt =
      status === "ONBOARDING"
        ? null
        : new Date(now.getTime() - (5 + Math.floor(random() * 70)) * DAY);
    const decided =
      status === "APPROVED" || status === "DENIED" || status === "DELETED";
    const row = {
      email: `${first}.${last}@firstbyte.test`.toLowerCase(),
      name: `${first} ${last}`,
      status,
      preferredName: random() < 0.25 ? first.slice(0, 3) : null,
      pronouns: pick(PRONOUNS),
      gradYear: 2027 + Math.floor(random() * 4),
      major: pick(MAJORS),
      submittedAt,
      decidedAt:
        decided && submittedAt ? new Date(submittedAt.getTime() + DAY) : null,
      decidedById: decided ? (approver?.id ?? null) : null,
    };
    if (status === "DELETED") {
      // What deleteOwnAccount leaves behind (src/server/users/mutations.ts).
      Object.assign(row, {
        name: "Former member",
        preferredName: null,
        pronouns: null,
        gradYear: null,
        major: null,
        deletedAt: new Date(now.getTime() - 3 * DAY),
      });
    }
    return row;
  });
  const memberRows = await tx.user.createManyAndReturn({ data: memberData });
  // The deleted row's email has to carry its own id, so it is set afterwards.
  for (const m of memberRows.filter((m) => m.status === "DELETED")) {
    await tx.user.update({
      where: { id: m.id },
      data: { email: `deleted-${m.id}@deleted.invalid` },
    });
  }

  // --- Team memberships ---------------------------------------------------
  const memberships = [];
  const add = (userId, team, role, status, at) =>
    memberships.push({
      userId,
      teamId: typeof team === "string" ? teamId[team] : team,
      role,
      status,
      joinedAt: at ?? new Date(now.getTime() - 60 * DAY),
      decidedAt:
        status === "PENDING"
          ? null
          : (at ?? new Date(now.getTime() - 59 * DAY)),
      decidedById: status === "PENDING" ? null : (approver?.id ?? null),
    });

  officers.forEach((o, i) => {
    for (const m of o.teams ?? [])
      add(officerRows[i].id, m.team, m.role ?? "MEMBER", "APPROVED");
  });
  if (inviteOnly) {
    add(admin.id, inviteOnly.id, "MEMBER", "APPROVED");
    add(officer.id, inviteOnly.id, "MEMBER", "APPROVED");
  } else {
    console.warn("  ! No invite-only team, so the fake e-board is on no team.");
  }
  FAKE_EBOARD.forEach((p, i) => {
    const id = eboardRows[i].id;
    if (inviteOnly)
      add(id, inviteOnly.id, p.eboardRole ?? "MEMBER", "APPROVED");
    if (!p.leads) return;
    if (teamId[p.leads]) add(id, p.leads, "LEAD", "APPROVED");
    else console.warn(`  ! No "${p.leads}" team, so ${p.name} leads nothing.`);
  });
  add(officer.id, openTeams[0].id, "LEAD", "APPROVED");
  add(member.id, openTeams[0].id, "MEMBER", "APPROVED");
  if (openTeams[2]) add(member.id, openTeams[2].id, "MEMBER", "APPROVED");
  add(
    pending.id,
    openTeams[1 % openTeams.length].id,
    "MEMBER",
    "PENDING",
    new Date(now.getTime() - DAY),
  );

  memberRows.forEach((m, i) => {
    const first = openTeams[i % openTeams.length];
    const second = openTeams[(i + 2) % openTeams.length];
    const requestedAt = m.submittedAt ?? undefined;
    if (m.status === "APPROVED") {
      add(m.id, first.id, "MEMBER", "APPROVED", requestedAt);
      if (random() < 0.3)
        add(m.id, second.id, "MEMBER", "APPROVED", requestedAt);
      // A few are waiting on, or were turned down for, an extra team.
      else if (i % 9 === 0)
        add(
          m.id,
          second.id,
          "MEMBER",
          "PENDING",
          new Date(now.getTime() - 2 * DAY),
        );
      else if (i % 13 === 0)
        add(m.id, second.id, "MEMBER", "REJECTED", requestedAt);
    } else if (m.status === "PENDING") {
      add(m.id, first.id, "MEMBER", "PENDING", requestedAt);
      if (i % 2 === 0) add(m.id, second.id, "MEMBER", "PENDING", requestedAt);
    } else if (m.status === "DENIED") {
      add(m.id, first.id, "MEMBER", "REJECTED", requestedAt);
    }
  });
  // One sign-up asks for the invite-only team, as in local-ui-sample-data.sql.
  const askingForInviteOnly = memberRows.find((m) => m.status === "PENDING");
  if (inviteOnly && askingForInviteOnly) {
    add(
      askingForInviteOnly.id,
      inviteOnly.id,
      "MEMBER",
      "PENDING",
      askingForInviteOnly.submittedAt,
    );
  }
  // A user can be on a team once (@@unique([userId, teamId])).
  const seen = new Set();
  const uniqueMemberships = memberships.filter((m) => {
    const key = `${m.userId}:${m.teamId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  await tx.teamMember.createMany({ data: uniqueMemberships });

  // --- Meetings -----------------------------------------------------------
  const weekStart = startOfWeek(now);
  const meetingData = [];
  let gmNumber = 0;
  for (let week = -7; week <= 7; week++) {
    const monday = weekStart + week * 7 * DAY;
    openTeams.forEach((team, i) => {
      meetingData.push({
        title: `${team.name} team meeting`,
        type: "WORKSHOP",
        teamId: team.id,
        // Monday to Thursday, 6pm Boston time (22:00 UTC in the fall).
        scheduledAt: new Date(monday + (i % 4) * DAY + 22 * HOUR),
        location: LOCATIONS[i % LOCATIONS.length],
      });
    });
    if (inviteOnly) {
      meetingData.push({
        title: "E-Board meeting",
        type: "EBOARD_MEETING",
        teamId: inviteOnly.id,
        scheduledAt: new Date(monday + 6 * DAY + 23 * HOUR),
        location: "Curry Student Center 333",
      });
    }
    if ((week + 7) % 2 === 0) {
      gmNumber += 1;
      meetingData.push({
        title: `General Meeting #${gmNumber}`,
        type: "GENERAL_MEETING",
        teamId: null,
        scheduledAt: new Date(monday + 2 * DAY + 23 * HOUR),
        location: "Richards Hall 235",
        isRequired: true,
      });
    }
    if ((week + 7) % 3 === 1) {
      meetingData.push({
        title: "FirstBites",
        type: "FIRSTBITES",
        teamId: null,
        scheduledAt: new Date(monday + 4 * DAY + 21 * HOUR),
        location: "Snell Library 090",
        description: "Snacks and a short talk. Everyone is welcome.",
      });
    }
  }
  // A meeting counts as past once it has finished (start + 3 hours), the
  // same length migration attendance_contract_data uses.
  const isPast = (m) => m.scheduledAt.getTime() + 3 * HOUR < now.getTime();
  for (const m of meetingData) {
    if (isPast(m))
      m.attendanceClosedAt = new Date(m.scheduledAt.getTime() + 3 * HOUR);
  }
  meetingData.sort((a, b) => a.scheduledAt - b.scheduledAt);
  const meetingRows = await tx.meeting.createManyAndReturn({
    data: meetingData,
  });

  // --- Attendance for closed meetings -------------------------------------
  // Closed means every expected person has a record (see closeAttendance in
  // src/server/attendance/mutations.ts). Expected is worked out like
  // expectedUsersWhere: approved accounts, and for a team meeting, approved
  // members of that team.
  const approvedIds = [
    ...officerRows,
    admin,
    officer,
    member,
    ...eboardRows,
    ...memberRows,
  ]
    .filter((u) => u.status === "APPROVED")
    .map((u) => u.id);
  const onTeam = new Map();
  for (const m of uniqueMemberships) {
    if (m.status !== "APPROVED") continue;
    if (!onTeam.has(m.teamId)) onTeam.set(m.teamId, []);
    onTeam.get(m.teamId).push(m.userId);
  }
  const approvedSet = new Set(approvedIds);

  const attendance = [];
  const feedback = [];
  for (const m of meetingRows.filter((m) => m.attendanceClosedAt)) {
    const expected =
      m.teamId === null
        ? approvedIds
        : (onTeam.get(m.teamId) ?? []).filter((id) => approvedSet.has(id));
    const recent = now.getTime() - m.scheduledAt.getTime() < 14 * DAY;
    for (const userId of expected) {
      const roll = random();
      const status =
        roll < 0.75 ? "PRESENT" : roll < 0.88 ? "ABSENT" : "EXCUSED";
      attendance.push({
        userId,
        meetingId: m.id,
        status,
        checkedInAt:
          status === "PRESENT"
            ? new Date(
                m.scheduledAt.getTime() + Math.floor(random() * 15) * 60 * 1000,
              )
            : null,
        notes: status === "EXCUSED" ? pick(EXCUSES) : null,
        // Present and Excused are set by the member; Absent by the close.
        markedById: status === "ABSENT" ? null : userId,
      });
      // Feedback opens for two weeks after a meeting. The test member never
      // leaves any, so you can try the form.
      if (
        status === "PRESENT" &&
        recent &&
        userId !== member.id &&
        random() < 0.3
      ) {
        const rating = 3 + Math.floor(random() * 3) - (random() < 0.1 ? 2 : 0);
        feedback.push({
          meetingId: m.id,
          authorId: userId,
          rating,
          comment: random() < 0.4 ? pick(COMMENTS) : null,
          category: pick(CATEGORIES),
          isAnonymous: random() < 0.3,
        });
      }
    }
  }
  await tx.attendance.createMany({ data: attendance });
  await tx.feedback.createMany({ data: feedback });

  // --- Slack links and e-board tasks ---------------------------------------
  const links = FAKE_EBOARD.flatMap((p, i) =>
    p.linkSlack === false
      ? []
      : [{ userId: eboardRows[i].id, slackUserId: p.slackUserId }],
  );
  await tx.slackLink.createMany({ data: links });
  const eboardByFirstName = Object.fromEntries(
    FAKE_EBOARD.map((p, i) => [p.name.split(" ")[0], eboardRows[i]]),
  );
  const closedEboardMeetings = meetingRows.filter(
    (m) => m.type === "EBOARD_MEETING" && m.attendanceClosedAt,
  );
  const reminderTasks = seedTasks({
    now,
    eboard: eboardByFirstName,
    // Approved, but not on the e-board: their task "needs a new owner".
    outsider: memberRows.find((u) => u.status === "APPROVED"),
    teamId,
    meeting: closedEboardMeetings.at(-1),
  });
  // Everyone on the e-board, with the team they lead, for the demo tasks.
  const eboardName = inviteOnly?.name;
  const leadOf = (teamsList) =>
    teamsList.find((m) => m.team !== eboardName && m.role === "LEAD")?.team ??
    null;
  const demoPeople = [
    ...officers.flatMap((o, i) =>
      (o.teams ?? []).some((m) => m.team === eboardName)
        ? [{ row: officerRows[i], leads: leadOf(o.teams) }]
        : [],
    ),
    ...FAKE_EBOARD.map((p, i) => ({
      row: eboardRows[i],
      leads: p.leads ?? null,
    })),
  ];
  const demo = seedDemoTasks({
    now,
    admin,
    officer,
    officerLeads: openTeams[0]?.name ?? null,
    people: demoPeople,
    president: eboardByFirstName.Maya,
    vicePresident: eboardByFirstName.Daniel,
    teamId,
    meetings: closedEboardMeetings,
  });
  const taskRows = await tx.task.createManyAndReturn({
    data: [...reminderTasks, ...demo],
  });
  // Alex isn't in the Slack sandbox, so the "assigned" DM for his task was
  // given up on. The board shows "Reminder not delivered" on it right away,
  // without anyone calling the reminder job.
  const alexTask = taskRows.find(
    (t) => t.ownerId === eboardByFirstName.Alex.id && t.status !== "DONE",
  );
  const reminders = alexTask
    ? [
        {
          taskId: alexTask.id,
          kind: "ASSIGNED",
          recipientId: alexTask.ownerId,
          dueDate: alexTask.dueDate,
          eventKey: alexTask.createdAt.toISOString(),
          text: `Maya assigned you a task: *${alexTask.title}*`,
          status: "FAILED",
          attempts: 6,
          firstAttemptAt: alexTask.createdAt,
          nextAttemptAt: alexTask.createdAt,
          finishedAt: new Date(alexTask.createdAt.getTime() + DAY),
          lastError: "channel_not_found",
          createdAt: alexTask.createdAt,
        },
      ]
    : [];
  await tx.taskReminder.createMany({ data: reminders });

  return {
    teams: teamRows.length,
    officers: officerRows.length,
    "test-login rows": 4,
    "fake e-board": eboardRows.length,
    "made-up members": memberRows.length,
    "team memberships": uniqueMemberships.length,
    "meetings (past / upcoming)": `${meetingRows.filter((m) => m.attendanceClosedAt).length} / ${meetingRows.filter((m) => !m.attendanceClosedAt).length}`,
    "attendance records": attendance.length,
    feedback: feedback.length,
    "slack links": links.length,
    "e-board tasks (reminder fixtures / demo)": `${reminderTasks.length} / ${demo.length}`,
    "task reminders": reminders.length,
  };
}

/**
 * When a seeded task was last changed, which the kanban shows as "Done <day>".
 * Open tasks: when they were created. Done ones: the evening before they were
 * due, kept between their creation and now.
 */
function lastChanged({ status, dueDate, createdAt }, now) {
  if (status !== "DONE") return createdAt;
  const eveningBefore = dueDate.getTime() - DAY + 23 * HOUR;
  return new Date(
    Math.min(now.getTime(), Math.max(createdAt.getTime(), eveningBefore)),
  );
}

/** Today's date in Boston, "YYYY-MM-DD", plus `days`. */
function bostonDay(now, days = 0) {
  const today = now.toLocaleDateString("en-CA", {
    timeZone: "America/New_York",
  });
  const d = new Date(`${today}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}

/**
 * E-board tasks at every stage the Slack reminders care about. Due dates are
 * counted from today in Boston. Each one's schedule started a week ago
 * (remindersFrom), so the reminder job's next run after 9am Boston today
 * sends what's due today, and nothing piles up:
 *
 *   Daniel   due today                 -> "due today"
 *   Jordan   due yesterday             -> "overdue" to Jordan and to Maya (creator)
 *   Maya     due in 2 days             -> "due in 2 days"
 *   Alex     due in 2 days             -> fails (not in the sandbox). Its
 *                                         "assigned" DM is seeded as failed, so
 *                                         "Reminder not delivered" shows already
 *   Taylor   due today                 -> nothing: not connected to Slack
 *   Riley    Done                      -> nothing
 *   outsider due in 3 days             -> nothing: needs a new owner
 *   Priya    4 days overdue            -> nothing: the overdue reminder was 3 days ago
 *   Sam      due in 6 days             -> nothing yet
 *
 * The cron job runs on production only. On preview, call it by hand (README:
 * "Cron on preview and locally"). Reseeding the next day shifts the dates
 * with it.
 */
function seedTasks({ now, eboard, outsider, teamId, meeting }) {
  const { Maya, Daniel, Jordan, Alex, Taylor, Riley, Priya, Sam } = eboard;
  const remindersFrom = new Date(now.getTime() - 7 * DAY);
  const createdAt = remindersFrom;
  const task = (title, owner, createdBy, days, extra = {}) => ({
    title,
    ownerId: owner.id,
    createdById: createdBy.id,
    dueDate: bostonDay(now, days),
    status: "TODO",
    remindersFrom,
    createdAt,
    meetingId: meeting?.id ?? null,
    ...extra,
  });
  const tasks = [
    task("Book Curry 333 for the spring kickoff", Daniel, Maya, 0),
    task("Send the sponsor follow-up to Wayfair", Jordan, Maya, -1, {
      status: "IN_PROGRESS",
      teamId: teamId["CS Curricula"] ?? null,
    }),
    task("Draft the volunteer sign-up form", Maya, Daniel, 2),
    task("Count robotics kits after the STEM workshop", Alex, Maya, 2, {
      teamId: teamId["STEM Curricula"] ?? null,
    }),
    task("Collect receipts for reimbursement", Taylor, Maya, 0),
    task("Post the GM recap on Instagram", Riley, Maya, 0, {
      status: "DONE",
      teamId: teamId["Brand and Marketing"] ?? null,
    }),
    task("Reserve a table at the involvement fair", Priya, Daniel, -4, {
      teamId: teamId["Events"] ?? null,
      notes: "Ask the involvement office which day we got.",
    }),
    task("Update the website's events page", Sam, Maya, 6, {
      teamId: teamId["Website"] ?? null,
      meetingId: null,
    }),
  ];
  if (outsider) {
    tasks.push(
      task("Hand over the club's Canva account", outsider, Maya, 3, {
        meetingId: null,
      }),
    );
  }
  return tasks.map((t) => ({ ...t, updatedAt: lastChanged(t, now) }));
}

/** Realistic work for each team, for the demo tasks. Used in order. */
const DEMO_TASK_POOL = {
  "CS Curricula": [
    { title: "Finish the Scratch lesson plan for week 6" },
    {
      title: "Review the intro-to-Python slides",
      notes: "Cut it down to 20 minutes. The kids lost focus last time.",
    },
    { title: "Write the end-of-unit coding quiz" },
    { title: "Print the debugging worksheets" },
    { title: "Record a demo video of the maze game" },
    { title: "Grade the week 5 project submissions" },
    { title: "Write the instructor notes for unit 4" },
  ],
  "STEM Curricula": [
    {
      title: "Order breadboards and LEDs for the circuits unit",
      notes: "Budget is $150. Get the receipt to the treasurer.",
    },
    { title: "Test run the paper-rocket activity" },
    { title: "Write the lab safety handout" },
    { title: "Restock the STEM supply bin" },
    { title: "Plan the bridge-building challenge" },
    { title: "Find a guest scientist for the chemistry day" },
    { title: "Write the parent permission slip for the field trip" },
  ],
  Website: [
    { title: "Add the spring dates to the events page" },
    {
      title: "Fix the mobile menu on the sponsors page",
      notes: "It overlaps the logo on iPhone SE sizes.",
    },
    { title: "Write alt text for the gallery photos" },
    { title: "Put the volunteer interest form on the site" },
    { title: "Swap in the new sponsor logos" },
    { title: "Speed up the home page images" },
    { title: "Add the spring officer bios" },
  ],
  Events: [
    {
      title: "Confirm catering for the end-of-semester social",
      notes: "About 60 people. Two vegan and one gluten-free so far.",
    },
    { title: "Book a room for the spring hack night" },
    { title: "Line up two FirstBites speakers" },
    { title: "Write the run-of-show for the spring showcase" },
    { title: "Get the photo release forms printed" },
    { title: "Order pizza for the hack night" },
    { title: "Make the sign-in sheet for the showcase" },
  ],
  "Brand and Marketing": [
    { title: "Design the spring recruitment flyer" },
    { title: "Schedule next week's Instagram posts" },
    {
      title: "Order club stickers",
      notes: "Same design as last year, 500 of them.",
    },
    { title: "Film a 30-second recap reel of the showcase" },
    { title: "Refresh the LinkedIn page banner" },
    { title: "Write the newsletter feature on the showcase" },
    { title: "Make the meet-the-e-board Instagram carousel" },
  ],
  general: [
    { title: "Draft the spring semester calendar" },
    {
      title: "Reconcile the treasury spreadsheet",
      notes: "Match it against the SGA ledger before break.",
    },
    { title: "Email partner schools about spring sessions" },
    { title: "Update the officer transition doc" },
    { title: "Renew the student org registration" },
    { title: "Collect volunteer hours for the fall report" },
    { title: "Write thank-you notes to the fall sponsors" },
    { title: "Set up the shared drive for spring" },
    { title: "Book the room for next week's e-board meeting" },
    {
      title: "Draft the spring recruitment plan",
      notes: "Goal: 40 new members. Lean on the involvement fair.",
    },
    { title: "Send the fall attendance numbers to the advisor" },
    { title: "Plan the e-board holiday dinner" },
    { title: "Reach out to two new sponsors" },
    { title: "Update the club constitution with the new roles" },
    { title: "Get quotes for spring club t-shirts" },
    { title: "Write the end-of-semester survey" },
  ],
};

/**
 * Due date (days from today) and status for each demo task, handed out in a
 * rotating order so the board has a believable mix: most tasks due in the next
 * few weeks, some already Done, and only a few overdue.
 */
const DEMO_SHAPES = [
  { days: 3, status: "IN_PROGRESS" },
  { days: 9, status: "TODO" },
  { days: -8, status: "DONE" },
  { days: 1, status: "TODO" },
  { days: 13, status: "TODO" },
  { days: 5, status: "IN_PROGRESS" },
  { days: -3, status: "DONE" },
  { days: 20, status: "TODO" },
  { days: 2, status: "TODO" },
];

/**
 * A full, believable e-board board for demos, on top of seedTasks' reminder
 * fixtures: tasks for everyone on the e-board (the real officers, the fake
 * e-board and the two test logins), drawn from the work of the team each one
 * leads, spread over the last few e-board meetings' action items.
 *
 * The test admin and test officer get a hand-picked set, so whoever demos with
 * them sees every part of Home's My tasks card and the board: overdue, due
 * today, due this week, later and Done. The test officer's tasks were created
 * by the test admin, so logging in as the officer shows that an owner can
 * change only the status.
 *
 * Every one of these has remindersFrom = now, so calling the reminder job
 * today sends only seedTasks' fixtures, never a DM for a demo task.
 */
function seedDemoTasks({
  now,
  admin,
  officer,
  officerLeads,
  people,
  president,
  vicePresident,
  teamId,
  meetings,
}) {
  const tasks = [];
  const meetingAt = (n) => meetings.at(n) ?? null;
  // Older work came out of older meetings; a few tasks were added between.
  const meetingFor = (days, k) => {
    if (k % 4 === 3) return null;
    if (days <= -5) return meetingAt(-3);
    if (days < 0) return meetingAt(-2);
    return meetingAt(k % 2 === 0 ? -1 : -2);
  };
  const add = (owner, createdBy, { title, notes }, days, status, k, team) => {
    const meeting = meetingFor(days, k);
    const createdAt = meeting
      ? new Date(meeting.scheduledAt.getTime() + HOUR + k * 60 * 1000)
      : new Date(
          Math.min(
            now.getTime() - 2 * DAY,
            bostonDay(now, days).getTime() - 6 * DAY,
          ) -
            k * HOUR,
        );
    tasks.push({
      title,
      notes: notes ?? null,
      ownerId: owner.id,
      createdById: createdBy.id,
      dueDate: bostonDay(now, days),
      status,
      teamId: team ? (teamId[team] ?? null) : null,
      meetingId: meeting?.id ?? null,
      createdAt,
      remindersFrom: now,
    });
  };

  // The test admin: every state the My tasks card and the board can show.
  [
    [
      {
        title: "Submit the spring budget request to SGA",
        notes: "Treasurer has the numbers. Needs a president's sign-off too.",
      },
      -1,
      "IN_PROGRESS",
      president,
    ],
    [
      { title: "Finalize the spring semester calendar" },
      0,
      "IN_PROGRESS",
      admin,
    ],
    [
      { title: "Confirm partner schools for spring sessions" },
      2,
      "TODO",
      vicePresident,
    ],
    [{ title: "Write the December newsletter intro" }, 4, "TODO", admin],
    [{ title: "Plan the officer transition meeting" }, 12, "TODO", president],
    [{ title: "Collect officer availability for spring" }, -5, "DONE", admin],
  ].forEach(([item, days, status, by], k) =>
    add(admin, by, item, days, status, k, null),
  );

  // The test officer: created by the test admin, so the officer can only
  // move them along.
  [
    [
      {
        title: "Pair new volunteers with lead instructors",
        notes: "Six new volunteers this semester. Aim for one per classroom.",
      },
      1,
      "IN_PROGRESS",
    ],
    [{ title: "Review the unit 3 Scratch slides" }, 3, "TODO"],
    [{ title: "Send the lesson schedule to the partner school" }, 8, "TODO"],
    [{ title: "Run the instructor training session" }, -4, "DONE"],
  ].forEach(([item, days, status], k) =>
    add(officer, admin, item, days, status, k, officerLeads),
  );

  // Everyone else on the e-board: two or three tasks from their own team.
  const used = {};
  const nextFrom = (pool) => {
    const list = DEMO_TASK_POOL[pool] ?? DEMO_TASK_POOL.general;
    const key = DEMO_TASK_POOL[pool] ? pool : "general";
    const i = used[key] ?? 0;
    used[key] = i + 1;
    return list[i % list.length];
  };
  people.forEach(({ row, leads }, i) => {
    const count = 2 + (i % 2);
    for (let k = 0; k < count; k++) {
      const { days, status } = DEMO_SHAPES[(i * 2 + k) % DEMO_SHAPES.length];
      // Half the time they wrote it themselves; otherwise the president or
      // vice president handed it out at the meeting.
      const by =
        k === 0
          ? row
          : row.id === president.id
            ? vicePresident
            : (i + k) % 2 === 0
              ? president
              : vicePresident;
      add(row, by, nextFrom(leads ?? "general"), days, status, k + i, leads);
    }
  });

  return tasks.map((t) => ({ ...t, updatedAt: lastChanged(t, now) }));
}

/**
 * Creates each test login, or resets its password if it exists. Email is
 * marked confirmed, so no confirmation mail is sent.
 */
async function upsertTestLogins(url, secretKey, accounts) {
  const supabase = createClient(url, secretKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const existing = new Map();
  for (let page = 1; ; page++) {
    const { data, error } = await supabase.auth.admin.listUsers({
      page,
      perPage: 1000,
    });
    if (error) throw new Error(`Could not list auth users: ${error.message}`);
    for (const u of data.users)
      if (u.email) existing.set(u.email.toLowerCase(), u.id);
    if (data.users.length < 1000) break;
  }
  for (const a of accounts) {
    const attributes = {
      password: a.password,
      email_confirm: true,
      user_metadata: { full_name: a.name },
    };
    const id = existing.get(a.email);
    const { error } = id
      ? await supabase.auth.admin.updateUserById(id, attributes)
      : await supabase.auth.admin.createUser({ email: a.email, ...attributes });
    if (error) throw new Error(`Could not set up ${a.email}: ${error.message}`);
  }
}
