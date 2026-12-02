"use client";

import * as React from "react";
import { UsersIcon, XIcon } from "lucide-react";

import { PersonAvatar } from "@/components/common/PersonAvatar";
import {
  addGroup,
  addPerson,
  groupOptions,
  matchPicker,
  removePerson,
  type GroupOption,
  type GroupTeam,
  type OwnerPicks,
} from "@/lib/tasks/groups";
import { ownerName, ownerRole, type OwnerChoice } from "@/lib/tasks/owners";
import { cn } from "@/lib/utils";

/** One row of the popup: a group option or a person. */
type Entry =
  | { kind: "group"; key: string; option: GroupOption; disabled: boolean }
  | { kind: "person"; key: string; owner: OwnerChoice; disabled: false };

/** "Jane Doe, John Roe", or "12 people" for a long list. */
function whoText(people: readonly OwnerChoice[]): string {
  if (people.length === 0) return "No leads yet";
  if (people.length > 3) return `${people.length} people`;
  return people.map(ownerName).join(", ");
}

/**
 * Picks one or more owners for new tasks: an ARIA 1.2 combobox whose picks
 * show as removable chips in the box.
 *
 * - The list offers groups first ("All e-board", "All team leads", each
 *   team's leads) and then people. Picking a group adds everyone in it as
 *   chips at once, so what will be created is always on screen. A team with
 *   no leads is listed greyed out.
 * - Typing filters both: "events" finds "Events leads" and the Events lead.
 * - Arrow keys move the highlight. Enter accepts it. Backspace in an empty
 *   box takes off the last chip. Escape closes the list, and a second Escape
 *   is left to whatever is around it.
 * - Leaving the field with text that matches exactly one entry picks it.
 *
 * Controlled: `picks` is who's picked (see lib/tasks/groups.ts OwnerPicks),
 * so the parent can reset it after a save. The text is the picker's own.
 *
 * For new tasks only, on the board's New task form and the meeting page's
 * Action items. An existing task has one owner: see OwnerCombobox.
 */
export type OwnersPickerProps = {
  owners: readonly OwnerChoice[];
  teams: readonly GroupTeam[];
  picks: OwnerPicks;
  onPicksChange: (picks: OwnerPicks) => void;
  /**
   * Enter was pressed. Runs after any highlighted entry is accepted, with the
   * picks as they are now, so the parent can move on without waiting for a
   * re-render. Without it, Enter only accepts.
   */
  onEnter?: (picks: OwnerPicks) => void;
  id?: string;
  placeholder?: string;
  readOnly?: boolean;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
  /** Classes for the box around the chips and the text. */
  className?: string;
  /** Classes for the popup list, e.g. a bigger text size. */
  listClassName?: string;
  /** Avatar size in the chips. */
  chipSize?: "sm" | "default";
};

export const OwnersPicker = React.forwardRef<
  HTMLInputElement,
  OwnersPickerProps
>(function OwnersPicker(
  {
    owners,
    teams,
    picks,
    onPicksChange,
    onEnter,
    id: idProp,
    placeholder,
    readOnly,
    className,
    listClassName,
    chipSize = "sm",
    ...aria
  },
  ref,
) {
  const autoId = React.useId();
  const id = idProp ?? autoId;
  const listId = `${id}-list`;
  const optionId = (key: string) => `${id}-opt-${key}`;

  const [text, setText] = React.useState("");
  const [open, setOpen] = React.useState(false);
  const [highlight, setHighlight] = React.useState(0);
  // Moved the highlight with the arrow keys since the text last changed. With
  // nothing typed, Enter accepts only then: the list opens on focus with "All
  // e-board" on top, and an Enter meant to move on mustn't pick everyone.
  const [navigated, setNavigated] = React.useState(false);

  const options = React.useMemo(
    () => groupOptions(owners, teams),
    [owners, teams],
  );
  const pickedIds = React.useMemo(
    () => new Set(picks.people.map((p) => p.id)),
    [picks.people],
  );

  const entries = React.useMemo<Entry[]>(() => {
    const { groups, people } = matchPicker(text, options, owners, pickedIds);
    return [
      ...groups
        // A group whose everyone is already picked would add nothing.
        .filter(
          (o) =>
            o.people.length === 0 || o.people.some((p) => !pickedIds.has(p.id)),
        )
        .map((option): Entry => ({
          kind: "group",
          key: option.key,
          option,
          disabled: option.people.length === 0,
        })),
      ...people.map((owner): Entry => ({
        kind: "person",
        key: `p${owner.id}`,
        owner,
        disabled: false,
      })),
    ];
  }, [text, options, owners, pickedIds]);

  const selectable = entries.filter((e) => !e.disabled);
  const showList = open && entries.length > 0;
  const showNoMatch = open && entries.length === 0 && text.trim() !== "";
  const active = showList
    ? selectable[Math.min(highlight, selectable.length - 1)]
    : undefined;

  const listRef = React.useRef<HTMLUListElement>(null);
  React.useEffect(() => {
    if (!active) return;
    listRef.current
      ?.querySelector(`#${CSS.escape(optionId(active.key))}`)
      ?.scrollIntoView({ block: "nearest" });
    // optionId only depends on id, which is stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const accept = (entry: Entry): OwnerPicks => {
    const next =
      entry.kind === "group"
        ? addGroup(picks, entry.option)
        : addPerson(picks, entry.owner);
    onPicksChange(next);
    setText("");
    setHighlight(0);
    setNavigated(false);
    return next;
  };

  /** The one entry the text can only mean, if there is one. */
  const resolve = (): OwnerPicks => {
    if (text.trim() && selectable.length === 1) {
      setOpen(false);
      return accept(selectable[0]);
    }
    return picks;
  };

  const remove = (personId: number) => {
    onPicksChange(removePerson(picks, personId));
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    switch (e.key) {
      case "ArrowDown":
      case "ArrowUp": {
        e.preventDefault();
        setNavigated(true);
        if (!showList) {
          setOpen(true);
          setHighlight(
            e.key === "ArrowDown" ? 0 : Math.max(selectable.length - 1, 0),
          );
          return;
        }
        if (selectable.length === 0) return;
        const step = e.key === "ArrowDown" ? 1 : -1;
        setHighlight((h) => (h + step + selectable.length) % selectable.length);
        return;
      }
      case "Enter": {
        // Picking from the list shouldn't also submit the form.
        e.preventDefault();
        if (readOnly) return;
        const now =
          active && (text.trim() || navigated) ? accept(active) : resolve();
        if (onEnter) {
          setOpen(false);
          onEnter(now);
        }
        return;
      }
      case "Tab":
        // Accept typed text and let focus move on as usual.
        if (text.trim()) {
          if (active) accept(active);
          else resolve();
        }
        setOpen(false);
        return;
      case "Backspace":
        if (!text && picks.people.length > 0 && !readOnly) {
          e.preventDefault();
          remove(picks.people[picks.people.length - 1].id);
        }
        return;
      case "Escape":
        if (open) {
          // Only the list closes; a dialog around this stays open.
          e.preventDefault();
          e.stopPropagation();
          setOpen(false);
        }
        return;
    }
  };

  const inputRef = React.useRef<HTMLInputElement>(null);
  React.useImperativeHandle(ref, () => inputRef.current!);

  const avatar =
    chipSize === "sm"
      ? "[&_[data-slot=avatar]]:size-5 [&_[data-slot=avatar-fallback]]:text-[9px]"
      : "[&_[data-slot=avatar]]:size-7 [&_[data-slot=avatar-fallback]]:text-[11px]";

  return (
    <div className="relative min-w-0">
      {/* The box looks like one input; a click anywhere in it types. */}
      <div
        data-invalid={aria["aria-invalid"] || undefined}
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) {
            e.preventDefault();
            inputRef.current?.focus();
          }
        }}
        className={cn(
          "flex min-h-9 w-full min-w-0 cursor-text flex-wrap items-center gap-1.5 rounded-md border border-input bg-transparent px-2 py-1 text-base shadow-xs transition-[color,box-shadow] md:text-sm dark:bg-input/30",
          "focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50",
          "data-[invalid]:border-destructive data-[invalid]:ring-destructive/20",
          className,
        )}
      >
        {picks.people.map((p) => (
          <span
            key={p.id}
            className={cn(
              "inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-full bg-muted py-0.5 pr-1 pl-0.5 text-[0.85em] font-medium",
              avatar,
            )}
          >
            <PersonAvatar name={ownerName(p)} size="sm" />
            <span className="truncate">{ownerName(p)}</span>
            {!readOnly && (
              <button
                type="button"
                aria-label={`Remove ${ownerName(p)}`}
                // mousedown, so the box's own handler doesn't refocus first.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  remove(p.id);
                  inputRef.current?.focus();
                }}
                className="grid size-5 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground outline-none hover:bg-foreground/10 hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                <XIcon aria-hidden="true" className="size-3" />
              </button>
            )}
          </span>
        ))}
        <input
          ref={inputRef}
          id={id}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={showList}
          aria-controls={listId}
          aria-activedescendant={active ? optionId(active.key) : undefined}
          aria-invalid={aria["aria-invalid"]}
          aria-describedby={aria["aria-describedby"]}
          autoComplete="off"
          spellCheck={false}
          readOnly={readOnly}
          value={text}
          placeholder={picks.people.length ? "Add someone" : placeholder}
          className="h-[calc(100%-2px)] min-w-[8ch] flex-1 bg-transparent px-1 py-1 outline-none placeholder:text-muted-foreground"
          onChange={(e) => {
            setText(e.target.value);
            setOpen(true);
            setHighlight(0);
            setNavigated(false);
          }}
          onFocus={() => {
            setOpen(true);
            setHighlight(0);
            setNavigated(false);
          }}
          onBlur={() => {
            resolve();
            setOpen(false);
          }}
          onKeyDown={handleKeyDown}
        />
      </div>

      <ul
        ref={listRef}
        id={listId}
        role="listbox"
        aria-label="Groups and e-board members"
        aria-multiselectable="true"
        hidden={!showList}
        className={cn(
          "absolute top-full left-0 z-30 mt-1 max-h-80 w-max max-w-[min(32rem,90vw)] min-w-full overflow-y-auto rounded-xl border bg-popover p-1 text-sm text-popover-foreground shadow-lg",
          listClassName,
        )}
      >
        {showList &&
          entries.map((entry, i) => {
            const selected = entry.key === active?.key;
            const firstPerson =
              entry.kind === "person" && entries[i - 1]?.kind === "group";
            return (
              <li
                key={entry.key}
                id={optionId(entry.key)}
                role="option"
                aria-selected={selected}
                aria-disabled={entry.disabled || undefined}
                className={cn(
                  "flex items-center gap-2 rounded-lg px-2 py-1.5",
                  entry.disabled
                    ? "cursor-default opacity-50"
                    : "cursor-pointer",
                  selected && "bg-accent text-accent-foreground",
                  firstPerson && "mt-1 border-t pt-2",
                )}
                // mousedown, not click: it lands before the input's blur.
                onMouseDown={(e) => {
                  e.preventDefault();
                  if (!entry.disabled && !readOnly) accept(entry);
                }}
                onMouseMove={() => {
                  if (!entry.disabled) setHighlight(selectable.indexOf(entry));
                }}
              >
                {entry.kind === "group" ? (
                  <>
                    <span className="grid size-7 shrink-0 place-items-center rounded-full bg-primary/12 text-primary">
                      <UsersIcon aria-hidden="true" className="size-3.5" />
                    </span>
                    <span className="min-w-0 truncate font-medium">
                      {entry.option.label}
                    </span>
                    <span className="ml-auto shrink-0 pl-3 text-right text-[0.85em] text-muted-foreground">
                      {whoText(entry.option.people)}
                    </span>
                  </>
                ) : (
                  <>
                    <PersonAvatar name={ownerName(entry.owner)} size="sm" />
                    <span className="min-w-0 truncate font-medium">
                      {ownerName(entry.owner)}
                    </span>
                    <span className="ml-auto shrink-0 pl-3 text-right text-[0.85em] text-muted-foreground">
                      {ownerRole(entry.owner)}
                    </span>
                  </>
                )}
              </li>
            );
          })}
      </ul>
      {showNoMatch && (
        <div
          className={cn(
            "absolute top-full left-0 z-30 mt-1 w-max max-w-[min(32rem,90vw)] min-w-full rounded-xl border bg-popover px-3 py-2 text-sm text-muted-foreground shadow-lg",
            listClassName,
          )}
        >
          No one on the e-board or team matches “{text.trim()}”.
        </div>
      )}
    </div>
  );
});
