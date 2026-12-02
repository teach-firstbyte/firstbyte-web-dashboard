"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { useAsyncAction } from "@/hooks/useAsyncAction";
import {
  TASK_STATUS,
  TASK_STATUS_OPTIONS,
  type TaskStatusValue,
} from "@/lib/enums";
import { formatIsoDate, formatShortDate } from "@/lib/format";
import { formatDueLong, formatDueShort } from "@/lib/tasks/board";
import {
  groupLabel,
  NO_PICKS,
  teamForPicks,
  type OwnerPicks,
} from "@/lib/tasks/groups";
import { ownerTeamId, type OwnerChoice } from "@/lib/tasks/owners";
import { DUE_HELP, describeDue, parseDue } from "@/lib/tasks/parseDue";
import {
  createTasks,
  deleteTask,
  updateTask,
  type TaskInput,
  type TaskScope,
} from "./api";
import { OwnerCombobox } from "./OwnerCombobox";
import { OwnersPicker } from "./OwnersPicker";
import { givenTo, GroupStatusList, type TaskGroupView } from "./TaskGroup";
import { ReminderNotDelivered } from "./SlackFlags";
import { taskStatusLabel } from "./TaskStatusControl";
import { permissionNote } from "./permissionText";
import { personName, type BoardTask, type TaskFormOptions } from "./types";

/** What the panel is showing: the New task form, or one task. */
export type TaskPanel = { kind: "new" } | { kind: "task"; task: BoardTask };

type FormState = {
  title: string;
  ownerId: string;
  /** What's typed in the owner box. `ownerId` is who it resolved to. */
  ownerText: string;
  /** "YYYY-MM-DD", or "" while `dueText` can't be read. */
  dueDate: string;
  /** What's typed in the due box: "fri", "12/4", "next week". */
  dueText: string;
  status: TaskStatusValue;
  /** A team's id, "" for none, or "own" for each copy to take its owner's. */
  teamId: string;
  meetingId: string;
  notes: string;
  /** New tasks only: everyone picked, each to get their own copy. */
  picks: OwnerPicks;
  /** The team was chosen by hand, so picking people no longer changes it. */
  teamTouched: boolean;
};

const BLANK: FormState = {
  title: "",
  ownerId: "",
  ownerText: "",
  dueDate: "",
  dueText: "",
  status: TASK_STATUS.TODO,
  teamId: "",
  meetingId: "",
  notes: "",
  picks: NO_PICKS,
  teamTouched: false,
};

/**
 * The team a new task gets from who's picked, until a team is chosen by hand:
 * one person's own team, as before; a team's leads, that team; anyone else,
 * each copy its owner's team.
 */
function teamFor(picks: OwnerPicks, owners: readonly OwnerChoice[]): string {
  if (picks.people.length === 0) return "";
  if (picks.people.length === 1) {
    return String(ownerTeamId(picks.people[0]) ?? "");
  }
  return String(teamForPicks(picks, owners));
}

/** The fields "Apply to all" sends to the rest of a group. */
const SHARED_KEYS: readonly (keyof TaskInput)[] = [
  "title",
  "dueDate",
  "notes",
  "teamId",
  "meetingId",
];

/** "2026-12-04" -> "12/4/26", which parseDue reads back as that exact day. */
function dueTextFor(iso: string): string {
  const [y, m, d] = iso.split("-");
  return `${Number(m)}/${Number(d)}/${y.slice(2)}`;
}

function fromTask(t: BoardTask): FormState {
  return {
    title: t.title,
    ownerId: String(t.ownerId),
    ownerText:
      personName(t.owner) + (t.needsNewOwner ? " (left the e-board)" : ""),
    dueDate: t.dueDate,
    dueText: dueTextFor(t.dueDate),
    status: t.status,
    teamId: t.teamId ? String(t.teamId) : "",
    meetingId: t.meetingId ? String(t.meetingId) : "",
    notes: t.notes ?? "",
    picks: NO_PICKS,
    teamTouched: true,
  };
}

function toInput(f: FormState): TaskInput {
  return {
    title: f.title.trim(),
    ownerId: Number(f.ownerId),
    dueDate: f.dueDate,
    status: f.status,
    teamId: f.teamId ? Number(f.teamId) : null,
    meetingId: f.meetingId ? Number(f.meetingId) : null,
    notes: f.notes.trim() || null,
  };
}

/** Only the fields that differ from the task, so the owner sends status alone. */
function changesFrom(task: BoardTask, next: TaskInput, canEdit: boolean) {
  const before = toInput(fromTask(task));
  const changes: Partial<TaskInput> = {};
  const keys = canEdit
    ? (Object.keys(next) as (keyof TaskInput)[])
    : (["status"] as const);
  for (const key of keys) {
    if (next[key] !== before[key]) {
      (changes as Record<string, unknown>)[key] = next[key];
    }
  }
  return changes;
}

/**
 * The right-hand panel for one task, and the New task form.
 *
 * Follows `task.can` to the letter: fields only the creator or a super admin
 * may change are shown as text for everyone else, with a note saying who
 * can; the status stays a control for the owner; and Delete asks again in
 * the panel's own footer before anything is removed.
 *
 * The owner and due fields are the same as on the meeting page's Action
 * items: the owner combobox matches names and roles ("events"), and the due
 * box reads "fri", "next week" or "12/4", with the date it picked shown
 * underneath.
 */
export function TaskSheet({
  panel,
  options,
  group,
  onOpenChange,
  onCloseAutoFocus,
}: {
  panel: TaskPanel | null;
  options: TaskFormOptions;
  /** The group the open task is a copy of, with everyone's copies. */
  group?: TaskGroupView | null;
  onOpenChange: (open: boolean) => void;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  // Radix keeps the panel mounted while it slides out, after `panel` has gone
  // null. Holding the last one keeps the body from blanking mid-animation.
  const [lingering, setLingering] = React.useState(panel);
  if (panel !== null && panel !== lingering) setLingering(panel);
  const shown = panel ?? lingering;

  const isNew = shown?.kind === "new";
  const task = shown?.kind === "task" ? shown.task : null;

  return (
    <Sheet open={panel !== null} onOpenChange={onOpenChange}>
      <SheetContent
        onCloseAutoFocus={onCloseAutoFocus}
        // Radix hears Escape before the owner pickers can stop it, so an
        // Escape meant to close a picker's list would close the panel and
        // lose the form. While a list is open, Escape is the list's.
        onEscapeKeyDown={(event) => {
          const target = event.target as HTMLElement | null;
          if (
            target?.getAttribute("role") === "combobox" &&
            target.getAttribute("aria-expanded") === "true"
          ) {
            event.preventDefault();
          }
        }}
        // Opening a task is usually to read it. Radix would focus the title
        // field, which selects it and brings up a phone's keyboard, so focus
        // the panel itself. The New task form keeps focus on its title.
        onOpenAutoFocus={(event) => {
          if (panel?.kind !== "task") return;
          event.preventDefault();
          (event.currentTarget as HTMLElement | null)?.focus();
        }}
      >
        {shown && (
          <>
            <SheetHeader>
              <SheetTitle>{isNew ? "New task" : "Task"}</SheetTitle>
              <SheetDescription>
                {isNew
                  ? "Give it to one person, a team's leads or the whole e-board. Each person gets their own copy."
                  : task &&
                    `Created by ${personName(task.createdBy)} on ${formatDueShort(formatIsoDate(task.createdAt))}`}
              </SheetDescription>
            </SheetHeader>
            <TaskForm
              // A fresh form for each task, and again after a save brings
              // back a newer copy of it.
              key={task ? `${task.id}-${String(task.updatedAt)}` : "new"}
              task={task}
              options={options}
              group={task ? (group ?? null) : null}
              onDone={() => onOpenChange(false)}
            />
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

function TaskForm({
  task,
  options,
  group,
  onDone,
}: {
  task: BoardTask | null;
  options: TaskFormOptions;
  group: TaskGroupView | null;
  onDone: () => void;
}) {
  const router = useRouter();
  const save = useAsyncAction();
  const remove = useAsyncAction();
  const [form, setForm] = React.useState<FormState>(() =>
    task ? fromTask(task) : BLANK,
  );
  const [touched, setTouched] = React.useState(false);
  const [confirmingDelete, setConfirmingDelete] = React.useState(false);
  // A save to a copy in a group that changes a shared field waits here for
  // "All N" or "Just this one".
  const [pendingChanges, setPendingChanges] =
    React.useState<Partial<TaskInput> | null>(null);

  const isNew = task === null;
  const canEdit = isNew || task.can.edit;
  const canStatus = isNew || task.can.changeStatus;
  const canDelete = !isNew && task.can.delete;

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const titleError =
    touched && !form.title.trim() ? "Give the task a title." : null;
  const ownerError = !touched
    ? null
    : isNew
      ? form.picks.people.length === 0
        ? "Pick a person, a team or All e-board."
        : null
      : !form.ownerId
        ? form.ownerText.trim()
          ? "Pick someone from the list."
          : "Pick an owner."
        : null;
  const picked = form.picks.people;
  const pickedLabel =
    picked.length > 1
      ? groupLabel(picked, options.owners, options.teams, form.picks.source)
      : null;
  const ownerHint =
    picked.length > 1
      ? `${givenTo({ label: pickedLabel!, total: picked.length })} each get their own copy.`.replace(
          /^./,
          (c) => c.toUpperCase(),
        )
      : null;
  const dueError =
    touched && !form.dueDate
      ? form.dueText.trim()
        ? `Can't read that date. ${DUE_HELP}.`
        : "Type a due date, like fri or 12/4."
      : null;
  const dueHint = form.dueDate
    ? describeDue(form.dueDate)
    : form.dueText.trim()
      ? DUE_HELP
      : "fri, tomorrow, next week, +3d, 12/4 or nov 30";

  // A task keeps showing its team and meeting even when they've dropped off
  // the pickers' lists (archived, older). An owner who left the e-board stays
  // as the typed text and id until someone picks a new one.
  const teamOptions = [...options.teams];
  if (task?.team && !teamOptions.some((t) => t.id === task.team!.id)) {
    teamOptions.push(task.team);
  }
  const meetingOptions = [...options.meetings];
  if (task?.meeting && !meetingOptions.some((m) => m.id === task.meeting!.id)) {
    meetingOptions.push(task.meeting);
  }
  const meetingLabel = (m: { title: string; scheduledAt: Date | string }) =>
    `${m.title}, ${formatShortDate(m.scheduledAt)}`;

  const hasOwner = isNew ? picked.length > 0 : !!form.ownerId;
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (canEdit && (!form.title.trim() || !hasOwner || !form.dueDate)) return;

    if (isNew) {
      save.run(async () => {
        const title = form.title.trim();
        const count = await createTasks({
          title,
          ownerIds: picked.map((p) => p.id),
          dueDate: form.dueDate,
          status: form.status,
          teamId:
            form.teamId === "own"
              ? "own"
              : form.teamId
                ? Number(form.teamId)
                : null,
          meetingId: form.meetingId ? Number(form.meetingId) : null,
          notes: form.notes.trim() || null,
          source: form.picks.source,
        });
        router.refresh();
        onDone();
        toast(
          count > 1 && pickedLabel
            ? `Added “${title}” for ${givenTo({ label: pickedLabel, total: count })}`
            : `Added “${title}”`,
        );
      });
      return;
    }

    const changes = changesFrom(task, toInput(form), task.can.edit);
    if (Object.keys(changes).length === 0) {
      onDone();
      return;
    }
    // A shared field on a copy in a group: ask whether it's for everyone.
    if (group && task.can.edit && SHARED_KEYS.some((k) => k in changes)) {
      setPendingChanges(changes);
      return;
    }
    saveChanges(changes, "one");
  };

  const saveChanges = (changes: Partial<TaskInput>, scope: TaskScope) =>
    save.run(async () => {
      await updateTask(task!.id, changes, scope);
      router.refresh();
      onDone();
      toast(
        scope === "group" && group
          ? `Saved to all ${group.total} copies`
          : "Changes saved",
      );
    });

  const confirmDelete = (scope: TaskScope) =>
    remove.run(async () => {
      await deleteTask(task!.id, scope);
      router.refresh();
      onDone();
      toast(
        scope === "group" && group
          ? `Deleted “${task!.title}” for all ${group.total}`
          : `Deleted “${task!.title}”`,
      );
    });

  const readOnly = (value: React.ReactNode) => (
    <p className="py-1.5 text-sm font-medium [overflow-wrap:anywhere]">
      {value}
    </p>
  );

  return (
    <form onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col">
      <SheetBody className="space-y-0">
        <FieldGroup className="gap-5">
          {!canEdit && task && <PermissionNote task={task} />}

          <Field data-invalid={!!titleError || undefined}>
            <FieldLabel htmlFor="task-title">Title</FieldLabel>
            {canEdit ? (
              <Input
                id="task-title"
                value={form.title}
                onChange={(e) => set("title", e.target.value)}
                placeholder="e.g. Book a room for the December GBM"
                maxLength={200}
                aria-invalid={!!titleError}
                autoFocus={isNew}
              />
            ) : (
              readOnly(task?.title)
            )}
            {titleError && <FieldError>{titleError}</FieldError>}
          </Field>

          <div className="grid grid-cols-[minmax(0,1fr)] gap-5 sm:grid-cols-2 sm:gap-3">
            <Field data-invalid={!!ownerError || undefined}>
              <FieldLabel htmlFor="task-owner">Owner</FieldLabel>
              {isNew ? (
                <OwnersPicker
                  id="task-owner"
                  owners={options.owners}
                  teams={options.teams}
                  picks={form.picks}
                  onPicksChange={(picks) =>
                    setForm((prev) => ({
                      ...prev,
                      picks,
                      teamId: prev.teamTouched
                        ? prev.teamId
                        : teamFor(picks, options.owners),
                    }))
                  }
                  placeholder="Name, team or role, like events"
                  aria-invalid={!!ownerError}
                  aria-describedby="task-owner-hint"
                />
              ) : canEdit ? (
                <OwnerCombobox
                  id="task-owner"
                  owners={options.owners}
                  value={form.ownerId ? Number(form.ownerId) : null}
                  onValueChange={(owner) =>
                    setForm((prev) => ({
                      ...prev,
                      ownerId: owner ? String(owner.id) : "",
                      // A new task takes the owner's team, like the meeting
                      // page does, unless a team is already picked.
                      teamId:
                        isNew && owner && !prev.teamId
                          ? String(ownerTeamId(owner) ?? "")
                          : prev.teamId,
                    }))
                  }
                  inputValue={form.ownerText}
                  onInputValueChange={(text) => set("ownerText", text)}
                  placeholder="Name or role, like events"
                  aria-invalid={!!ownerError}
                />
              ) : (
                readOnly(task && personName(task.owner))
              )}
              {ownerError ? (
                <FieldError>{ownerError}</FieldError>
              ) : (
                ownerHint && (
                  <FieldDescription id="task-owner-hint">
                    {ownerHint}
                  </FieldDescription>
                )
              )}
            </Field>

            <Field data-invalid={!!dueError || undefined}>
              <FieldLabel htmlFor="task-due">Due</FieldLabel>
              {canEdit ? (
                <Input
                  id="task-due"
                  value={form.dueText}
                  onChange={(e) => {
                    const dueText = e.target.value;
                    setForm((prev) => ({
                      ...prev,
                      dueText,
                      dueDate: parseDue(dueText) ?? "",
                    }));
                  }}
                  placeholder="fri, 12/4, next week"
                  autoComplete="off"
                  aria-invalid={!!dueError}
                  aria-describedby="task-due-hint"
                />
              ) : (
                readOnly(task && formatDueLong(task.dueDate))
              )}
              {dueError ? (
                <FieldError>{dueError}</FieldError>
              ) : (
                canEdit && (
                  <FieldDescription
                    id="task-due-hint"
                    className={form.dueDate ? "text-primary" : undefined}
                  >
                    {dueHint}
                  </FieldDescription>
                )
              )}
            </Field>
          </div>

          <div className="grid grid-cols-[minmax(0,1fr)] gap-5 sm:grid-cols-2 sm:gap-3">
            <Field>
              <FieldLabel htmlFor="task-status">Status</FieldLabel>
              {canStatus ? (
                <NativeSelect
                  id="task-status"
                  data-full
                  value={form.status}
                  onChange={(e) =>
                    set("status", e.target.value as TaskStatusValue)
                  }
                >
                  {TASK_STATUS_OPTIONS.map((o) => (
                    <NativeSelectOption key={o.value} value={o.value}>
                      {o.label}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              ) : (
                readOnly(task && taskStatusLabel(task.status))
              )}
            </Field>

            <Field>
              <FieldLabel htmlFor="task-team">Team</FieldLabel>
              {canEdit ? (
                <NativeSelect
                  id="task-team"
                  data-full
                  value={form.teamId}
                  onChange={(e) =>
                    setForm((prev) => ({
                      ...prev,
                      teamId: e.target.value,
                      teamTouched: true,
                    }))
                  }
                >
                  {(picked.length > 1 || form.teamId === "own") && (
                    <NativeSelectOption value="own">
                      Each person&apos;s own team
                    </NativeSelectOption>
                  )}
                  <NativeSelectOption value="">No team</NativeSelectOption>
                  {teamOptions.map((t) => (
                    <NativeSelectOption key={t.id} value={t.id}>
                      {t.name}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              ) : (
                readOnly(task?.team?.name ?? "No team")
              )}
            </Field>
          </div>

          <Field>
            <FieldLabel htmlFor="task-meeting">From meeting</FieldLabel>
            {canEdit ? (
              <NativeSelect
                id="task-meeting"
                data-full
                value={form.meetingId}
                onChange={(e) => set("meetingId", e.target.value)}
              >
                <NativeSelectOption value="">
                  Not from a meeting
                </NativeSelectOption>
                {meetingOptions.map((m) => (
                  <NativeSelectOption key={m.id} value={m.id}>
                    {meetingLabel(m)}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            ) : (
              readOnly(
                task?.meeting
                  ? meetingLabel(task.meeting)
                  : "Not from a meeting",
              )
            )}
          </Field>

          <Field>
            <FieldLabel htmlFor="task-notes">Notes</FieldLabel>
            {canEdit ? (
              <Textarea
                id="task-notes"
                value={form.notes}
                onChange={(e) => set("notes", e.target.value)}
                placeholder="Context, links, who you're waiting on"
                rows={3}
                maxLength={5000}
              />
            ) : task?.notes ? (
              <p className="py-1.5 text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">
                {task.notes}
              </p>
            ) : (
              <p className="py-1.5 text-sm text-muted-foreground">No notes</p>
            )}
          </Field>

          {group && task && (
            <Field>
              <FieldLabel>
                Shared with{" "}
                {givenTo({ label: group.label, total: group.total })} ·{" "}
                {group.done} of {group.total} done
              </FieldLabel>
              <GroupStatusList group={group} currentId={task.id} />
            </Field>
          )}

          <ReminderNotDelivered undelivered={task?.reminderUndelivered} />

          {save.error && (
            <p className="text-sm text-destructive">{save.error}</p>
          )}
        </FieldGroup>
      </SheetBody>

      <SheetFooter className="flex-wrap items-center p-5">
        {pendingChanges && task && group ? (
          <div className="flex w-full flex-col gap-3" role="alert">
            <p className="text-sm">
              <b className="font-semibold">
                Save to all {group.total} copies, or just this one?
              </b>{" "}
              Everyone keeps their own status.
            </p>
            {save.error && (
              <p className="text-sm text-destructive">{save.error}</p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                pending={save.pending}
                pendingLabel="Saving…"
                onClick={() => saveChanges(pendingChanges, "group")}
                autoFocus
              >
                All {group.total}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={save.pending}
                onClick={() => saveChanges(pendingChanges, "one")}
              >
                Just this one
              </Button>
              <Button
                type="button"
                variant="ghost"
                disabled={save.pending}
                onClick={() => setPendingChanges(null)}
              >
                Back
              </Button>
            </div>
          </div>
        ) : confirmingDelete && task ? (
          <div className="flex w-full flex-col gap-3" role="alert">
            <p className="text-sm">
              {group ? (
                <>
                  <b className="font-semibold">Delete “{task.title}”?</b>{" "}
                  {group.total} people have a copy. Delete all of them, or just
                  {` ${personName(task.owner)}`}&apos;s? Reminders stop for any
                  deleted. This can&apos;t be undone.
                </>
              ) : (
                <>
                  <b className="font-semibold">Delete “{task.title}”?</b>{" "}
                  It&apos;s removed for everyone and its reminders stop. This
                  can&apos;t be undone.
                </>
              )}
            </p>
            {remove.error && (
              <p className="text-sm text-destructive">{remove.error}</p>
            )}
            <div className="flex flex-wrap gap-2">
              {group && (
                <Button
                  type="button"
                  variant="destructive"
                  pending={remove.pending}
                  pendingLabel="Deleting…"
                  onClick={() => confirmDelete("group")}
                >
                  Delete all {group.total}
                </Button>
              )}
              <Button
                type="button"
                variant={group ? "outline" : "destructive"}
                pending={!group && remove.pending}
                pendingLabel="Deleting…"
                disabled={!!group && remove.pending}
                onClick={() => confirmDelete("one")}
              >
                {group ? "Just this one" : "Delete task"}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={remove.pending}
                onClick={() => setConfirmingDelete(false)}
                autoFocus
              >
                Keep it
              </Button>
            </div>
          </div>
        ) : (
          <>
            {canDelete && (
              <Button
                type="button"
                variant="ghost"
                className="text-muted-foreground hover:text-destructive"
                onClick={() => setConfirmingDelete(true)}
              >
                Delete
              </Button>
            )}
            <span className="flex-1" />
            <Button
              type="button"
              variant="outline"
              onClick={onDone}
              disabled={save.pending}
            >
              {canStatus ? "Cancel" : "Close"}
            </Button>
            {canStatus && (
              <Button
                type="submit"
                pending={save.pending}
                pendingLabel="Saving…"
              >
                {isNew ? "Add task" : "Save"}
              </Button>
            )}
          </>
        )}
      </SheetFooter>
    </form>
  );
}

/** Says who can change what, for anyone who can't edit this task. */
function PermissionNote({ task }: { task: BoardTask }) {
  return (
    <p className="rounded-xl bg-muted px-3 py-2.5 text-[13px] text-muted-foreground">
      {permissionNote(task)}
    </p>
  );
}
