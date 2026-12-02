import assert from "node:assert/strict";
import { test } from "vitest";

import {
  addGroup,
  addPerson,
  groupLabel,
  groupOptions,
  groupProgress,
  matchGroupOptions,
  NO_PICKS,
  progressText,
  removePerson,
  SHARED_LABEL,
  teamForPicks,
  type OwnerPicks,
} from "./groups.ts";
import type { OwnerChoice } from "./owners.ts";

const EVENTS = { id: 1, name: "Events" };
const BRAND = { id: 2, name: "Brand and Marketing" };
const WEBSITE = { id: 3, name: "Website" };
const TEAMS = [EVENTS, BRAND, WEBSITE];

const person = (
  id: number,
  name: string,
  leads: { id: number; name: string }[] = [],
): OwnerChoice => ({ id, name, preferredName: null, leads });

const MAYA = person(1, "Maya Okafor");
const JOHN = person(2, "John Roe", [EVENTS]);
const JANE = person(3, "Jane Doe", [EVENTS]);
const JACK = person(4, "Jack Hill", [BRAND]);
const CHARLOTTE = person(5, "Charlotte Wu", [BRAND]);
const BOARD = [MAYA, JOHN, JANE, JACK, CHARLOTTE];

const ids = (people: readonly { id: number }[]) =>
  people.map((p) => p.id).sort((a, b) => a - b);
const option = (key: string) =>
  groupOptions(BOARD, TEAMS).find((o) => o.key === key)!;

test("offers the two presets, then each team's leads by name", () => {
  const options = groupOptions(BOARD, TEAMS);
  assert.deepEqual(
    options.map((o) => o.label),
    [
      "All e-board",
      "All team leads",
      "Brand and Marketing leads",
      "Events leads",
      "Website leads",
    ],
  );
  assert.deepEqual(ids(option("all-eboard").people), [1, 2, 3, 4, 5]);
  assert.deepEqual(ids(option("all-leads").people), [2, 3, 4, 5]);
  assert.deepEqual(ids(option("team-1").people), [2, 3]);
});

test("a team is its leads only, and one nobody leads has no people", () => {
  // Maya leads nothing, so no team brings her in.
  assert.ok(!option("team-1").people.includes(MAYA));
  assert.deepEqual(option("team-3").people, []);
});

test("matches group labels by any word", () => {
  const labels = (q: string) =>
    matchGroupOptions(q, groupOptions(BOARD, TEAMS)).map((o) => o.label);
  assert.deepEqual(labels("events"), ["Events leads"]);
  assert.deepEqual(labels("all"), ["All e-board", "All team leads"]);
  assert.deepEqual(labels("brand"), ["Brand and Marketing leads"]);
  assert.deepEqual(labels("team leads"), ["All team leads"]);
  assert.deepEqual(labels("ev lea"), ["Events leads"]);
  assert.equal(labels("").length, 5);
  assert.deepEqual(labels("zzz"), []);
});

test("picking a team into an empty list keeps where they came from", () => {
  const picks = addGroup(NO_PICKS, option("team-1"));
  assert.deepEqual(ids(picks.people), [2, 3]);
  assert.deepEqual(picks.source, { kind: "team", teamId: 1 });
});

test("adding or removing anyone makes it a hand-picked list", () => {
  const events = addGroup(NO_PICKS, option("team-1"));
  assert.equal(addPerson(events, MAYA).source, null);
  assert.equal(removePerson(events, JOHN.id).source, null);
  assert.equal(addGroup(events, option("team-2")).source, null);
});

test("someone picked twice is listed once", () => {
  const picks = addGroup(addPerson(NO_PICKS, JOHN), option("team-1"));
  assert.deepEqual(ids(picks.people), [2, 3]);
  // A group that adds no one changes nothing, the source included.
  const events = addGroup(NO_PICKS, option("team-1"));
  assert.equal(addGroup(events, option("team-1")), events);
  assert.equal(addPerson(events, JANE), events);
});

test("the label is the one option that is exactly these people", () => {
  const label = (people: OwnerChoice[], hint?: OwnerPicks["source"]) =>
    groupLabel(people, BOARD, TEAMS, hint);
  assert.equal(label([JOHN, JANE]), "Events leads");
  assert.equal(label([JACK, CHARLOTTE]), "Brand and Marketing leads");
  assert.equal(label(BOARD), "All e-board");
  assert.equal(label([JOHN, JANE, JACK, CHARLOTTE]), "All team leads");
  // Hand-edited: one Events lead and one Brand lead.
  assert.equal(label([JOHN, JACK]), SHARED_LABEL);
  assert.equal(label([MAYA, JOHN, JANE]), SHARED_LABEL);
});

test("when two options are the same people, the one picked wins", () => {
  // Only Events has leads, so its leads are also all the team leads.
  const board = [MAYA, JOHN, JANE];
  assert.equal(groupLabel([JOHN, JANE], board, TEAMS), "Events leads");
  assert.equal(
    groupLabel([JOHN, JANE], board, TEAMS, { kind: "all-leads" }),
    "All team leads",
  );
  // A hint that doesn't match is ignored, not believed.
  assert.equal(
    groupLabel([JOHN, MAYA], board, TEAMS, { kind: "team", teamId: 1 }),
    SHARED_LABEL,
  );
});

test("a team's leads label their copies with that team", () => {
  assert.equal(teamForPicks(addGroup(NO_PICKS, option("team-1")), BOARD), 1);
  // The same two people picked one by one are still the Events leads.
  const byHand = addPerson(addPerson(NO_PICKS, JANE), JOHN);
  assert.equal(teamForPicks(byHand, BOARD), 1);
});

test("anyone else's copies each take their owner's team", () => {
  assert.equal(
    teamForPicks(addGroup(NO_PICKS, option("all-eboard")), BOARD),
    "own",
  );
  assert.equal(
    teamForPicks(addPerson(addPerson(NO_PICKS, JOHN), JACK), BOARD),
    "own",
  );
  assert.equal(teamForPicks(addPerson(NO_PICKS, JOHN), BOARD), "own");
  // Picked as all team leads stays that, though Events has every lead.
  const board = [MAYA, JOHN, JANE];
  const leads = addGroup(NO_PICKS, {
    source: { kind: "all-leads" },
    people: [JOHN, JANE],
  });
  assert.equal(teamForPicks(leads, board), "own");
});

test("counts each group's copies and how many are done", () => {
  const g = { id: 9, label: "Events leads" };
  const tasks = [
    { id: 1, status: "DONE", group: g },
    { id: 2, status: "TODO", group: g },
    { id: 3, status: "IN_PROGRESS", group: g },
    { id: 4, status: "TODO", group: null },
    // The only copy left of another group: reads as an ordinary task.
    { id: 5, status: "TODO", group: { id: 10, label: "Shared" } },
  ];
  const groups = groupProgress(tasks);
  assert.deepEqual([...groups.keys()], [9]);
  const events = groups.get(9)!;
  assert.equal(events.total, 3);
  assert.equal(events.done, 1);
  assert.deepEqual(ids(events.tasks), [1, 2, 3]);
  assert.equal(progressText(events), "Events leads · 1 of 3 done");
});
