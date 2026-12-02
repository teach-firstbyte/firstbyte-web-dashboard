/**
 * Giving one task to several people at once: the picker's group options
 * ("All e-board", "Events leads"), what the people picked add up to, the
 * group's saved label, and its progress on the board.
 *
 * Each person gets their own copy of the task; the copies share a TaskGroup
 * row (see schema.prisma). Who is in a group is fixed when it is made.
 *
 * Shared by the New task form, the meeting page's Action items, the board,
 * and the server (which works the label out again rather than trusting the
 * browser's). Imports only ./owners, which imports nothing, so client
 * components can load it.
 */
import { matchOwners, type OwnerChoice } from "./owners";

/** A team a task can be labelled with, and a team the picker can offer. */
export type GroupTeam = { id: number; name: string };

/** Where a set of people came from, when it came from one group option. */
export type GroupSource =
  | { kind: "all-eboard" }
  | { kind: "all-leads" }
  | { kind: "team"; teamId: number };

/** The label of a group that matches no single option. */
export const SHARED_LABEL = "Shared";

/** One of the picker's options that stands for several people. */
export type GroupOption = {
  /** Stable for React keys and option ids: "all-eboard", "team-4". */
  key: string;
  source: GroupSource;
  /** "All e-board", "Events leads". Also the group's label. */
  label: string;
  /** Who picking it adds. Empty for a team with no leads: shown greyed out. */
  people: OwnerChoice[];
};

/** Who a group option stands for, from the e-board as the picker has it. */
export function peopleFor<T extends OwnerChoice>(
  source: GroupSource,
  owners: readonly T[],
): T[] {
  switch (source.kind) {
    case "all-eboard":
      return [...owners];
    case "all-leads":
      return owners.filter((o) => o.leads.length > 0);
    case "team":
      return owners.filter((o) => o.leads.some((t) => t.id === source.teamId));
  }
}

/** "All e-board", "All team leads", "Events leads". */
export function sourceLabel(
  source: GroupSource,
  teams: readonly GroupTeam[],
): string {
  switch (source.kind) {
    case "all-eboard":
      return "All e-board";
    case "all-leads":
      return "All team leads";
    case "team":
      return `${teams.find((t) => t.id === source.teamId)?.name ?? "Team"} leads`;
  }
}

/**
 * Every group option, in the order the picker lists them: the two presets,
 * then each team's leads by team name. A team nobody leads is still listed,
 * with no people, so the picker can show it greyed out.
 */
export function groupOptions(
  owners: readonly OwnerChoice[],
  teams: readonly GroupTeam[],
): GroupOption[] {
  const sources: GroupSource[] = [
    { kind: "all-eboard" },
    { kind: "all-leads" },
    ...[...teams]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((t): GroupSource => ({ kind: "team", teamId: t.id })),
  ];
  return sources.map((source) => ({
    key: source.kind === "team" ? `team-${source.teamId}` : source.kind,
    source,
    label: sourceLabel(source, teams),
    people: peopleFor(source, owners),
  }));
}

const words = (s: string) =>
  s
    .toLowerCase()
    .split(/[\s&,/-]+/)
    .filter(Boolean);

/**
 * The group options whose label starts with what was typed, or has a word
 * that does: "events" and "lead" both find "Events leads", "all" finds both
 * presets, "e-board" finds "All e-board". An empty query matches all of them.
 */
export function matchGroupOptions(
  query: string,
  options: readonly GroupOption[],
): GroupOption[] {
  const q = query.trim().toLowerCase().replace(/\s+/g, " ");
  if (!q) return [...options];
  // Every word typed starts some word of the label: "team leads", "ev lea".
  const typed = words(q);
  return options.filter((o) => {
    const label = o.label.toLowerCase();
    const labelWords = words(label);
    return (
      label.startsWith(q) ||
      typed.every((t) => labelWords.some((w) => w.startsWith(t)))
    );
  });
}

/** Everything the picker can offer for what's typed, people last. */
export function matchPicker<T extends OwnerChoice>(
  query: string,
  options: readonly GroupOption[],
  owners: readonly T[],
  pickedIds: ReadonlySet<number>,
): { groups: GroupOption[]; people: T[] } {
  return {
    groups: matchGroupOptions(query, options),
    people: matchOwners(query, owners).filter((o) => !pickedIds.has(o.id)),
  };
}

/**
 * Who's picked so far, in the order they were added, and the one group
 * option they came from, if they came from exactly one with nothing added or
 * removed since. `source` is a hint: the label is worked out from the people
 * (groupLabel), so a hand-edited list reads "Shared" whatever it says.
 */
export type OwnerPicks<T extends OwnerChoice = OwnerChoice> = {
  people: T[];
  source: GroupSource | null;
};

export const NO_PICKS: OwnerPicks<never> = { people: [], source: null };

const sameIds = (a: readonly { id: number }[], b: readonly { id: number }[]) =>
  a.length === b.length &&
  ((ids) => b.every((o) => ids.has(o.id)))(new Set(a.map((o) => o.id)));

/** Adds one person. Someone already picked is left where they are. */
export function addPerson<T extends OwnerChoice>(
  picks: OwnerPicks<T>,
  person: T,
): OwnerPicks<T> {
  if (picks.people.some((p) => p.id === person.id)) return picks;
  return { people: [...picks.people, person], source: null };
}

/**
 * Adds everyone a group option stands for. Into an empty list it keeps the
 * option as the source; into a list that already has people, the result is
 * a mix. Someone in both is added once.
 */
export function addGroup<T extends OwnerChoice>(
  picks: OwnerPicks<T>,
  option: { source: GroupSource; people: readonly T[] },
): OwnerPicks<T> {
  if (picks.people.length === 0) {
    return { people: [...option.people], source: option.source };
  }
  const have = new Set(picks.people.map((p) => p.id));
  const added = option.people.filter((p) => !have.has(p.id));
  if (added.length === 0) return picks;
  return { people: [...picks.people, ...added], source: null };
}

/** Takes one person off. What's left is a hand-picked list. */
export function removePerson<T extends OwnerChoice>(
  picks: OwnerPicks<T>,
  personId: number,
): OwnerPicks<T> {
  if (!picks.people.some((p) => p.id === personId)) return picks;
  return {
    people: picks.people.filter((p) => p.id !== personId),
    source: null,
  };
}

/**
 * The label a group of these people is saved with.
 *
 * Exactly the people of one option gets that option's label; anything else
 * is "Shared". When more than one option has the same people (Events is the
 * only team with leads, so its leads are also all the team leads), `hint`,
 * the option they were picked from, decides. Without one: all e-board, then
 * a team, then all team leads.
 */
export function groupLabel(
  people: readonly { id: number }[],
  owners: readonly OwnerChoice[],
  teams: readonly GroupTeam[],
  hint?: GroupSource | null,
): string {
  const matches = (source: GroupSource) => {
    const members = peopleFor(source, owners);
    return members.length > 0 && sameIds(members, people);
  };
  if (hint && matches(hint)) return sourceLabel(hint, teams);
  const order: GroupSource[] = [
    { kind: "all-eboard" },
    ...teams.map((t): GroupSource => ({ kind: "team", teamId: t.id })),
    { kind: "all-leads" },
  ];
  const found = order.find(matches);
  return found ? sourceLabel(found, teams) : SHARED_LABEL;
}

/**
 * The team a set of picks labels its tasks with: the team, when the people
 * are exactly that team's leads; otherwise "own", each copy taking its
 * owner's team. One person is their own team, as before groups.
 */
export function teamForPicks(
  picks: OwnerPicks,
  owners: readonly OwnerChoice[],
): number | "own" {
  // Picked as "All team leads" stays that, even if one team has every lead.
  if (picks.people.length < 2 || (picks.source && picks.source.kind !== "team"))
    return "own";
  // The team they were picked from first, then any team they happen to lead.
  const candidates = [
    ...(picks.source?.kind === "team" ? [picks.source.teamId] : []),
    ...owners.flatMap((o) => o.leads.map((t) => t.id)),
  ];
  const teamId = candidates.find((id) =>
    sameIds(peopleFor({ kind: "team", teamId: id }, owners), picks.people),
  );
  return teamId ?? "own";
}

/** A task as the group helpers read it. */
type GroupedTask = {
  id: number;
  status: string;
  group: { id: number; label: string } | null;
};

/** One group's copies on the board, and how many are done. */
export type GroupProgress<T extends GroupedTask> = {
  id: number;
  label: string;
  done: number;
  total: number;
  tasks: T[];
};

/**
 * Each group's copies among these tasks, by group id. A group with one copy
 * left (the rest deleted) is left out: it reads as an ordinary task.
 */
export function groupProgress<T extends GroupedTask>(
  tasks: readonly T[],
): Map<number, GroupProgress<T>> {
  const byGroup = new Map<number, GroupProgress<T>>();
  for (const task of tasks) {
    if (!task.group) continue;
    const g = byGroup.get(task.group.id) ?? {
      id: task.group.id,
      label: task.group.label,
      done: 0,
      total: 0,
      tasks: [],
    };
    g.total += 1;
    if (task.status === "DONE") g.done += 1;
    g.tasks.push(task);
    byGroup.set(task.group.id, g);
  }
  for (const [id, g] of byGroup) if (g.total < 2) byGroup.delete(id);
  return byGroup;
}

/** "Events leads · 5 of 8 done". */
export function progressText(g: {
  label: string;
  done: number;
  total: number;
}): string {
  return `${g.label} · ${g.done} of ${g.total} done`;
}
