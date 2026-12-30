import type { EnvironmentId, ProjectId, ThreadGroup } from "@yunoo/contracts";
import { formatBotTime } from "@yunoo/client-runtime/state/botStatus";
import { effectiveSnoozed } from "@yunoo/client-runtime/state/thread-settled";
import {
  resolveSettledThreadTimestamp,
  resolveThreadActivityTimestamp,
} from "@yunoo/client-runtime/state/thread-sort";
import { Link } from "@tanstack/react-router";
import { part, plural, useGT } from "gt-react";
import {
  ArchiveIcon,
  ChevronDownIcon,
  CornerDownRightIcon,
  EllipsisIcon,
  HistoryIcon,
  SearchIcon,
} from "lucide-react";
import {
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";

import { openContextMenuFromKeyboard } from "../../contextMenuSource";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { cn } from "../../lib/utils";
import { useVisibleThreadShells } from "../../state/entities";
import { useOlderSettledShelf } from "../../state/olderSettledShelf";
import { ThreadDot, useThreadDot } from "../ThreadDot";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { ListRow } from "./ListRow";
import { type BotTabs, otherThreads, type TabThread, threadBlocks } from "./threadTabs.logic";

/** A row of the list: a control's height, and a hover that shows on the list's raised surface. */
const ROW_CLASS =
  "h-7.5 rounded-nd-control px-2 text-nd-control hover:bg-nd-control focus-visible:bg-nd-control disabled:cursor-default disabled:text-nd-text-muted disabled:hover:bg-transparent";

/** A square button after the tabs. */
export function RowButton({ className, ...props }: ComponentProps<"button">) {
  return (
    <button
      type="button"
      className={cn(
        "relative grid size-(--nd-control-height) shrink-0 cursor-pointer place-items-center rounded-nd-control border border-transparent text-nd-text-muted outline-none hover:text-nd-text focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-popup-open:border-nd-line-selected data-popup-open:bg-nd-selected data-popup-open:text-nd-text [&>svg]:size-4",
        className,
      )}
      {...props}
    />
  );
}

export interface ThreadRowActions {
  readonly tooltipOf: (entry: TabThread) => string;
  readonly isUnread: (entry: TabThread) => boolean;
  readonly onOpen: (entry: TabThread) => void;
  readonly onContextMenu: (event: ReactMouseEvent, entry: TabThread) => void;
}

/** Opens a group's menu where the event says; `close` closes the list. */
type OpenGroupMenu = (
  event: ReactMouseEvent,
  target: { readonly group: ThreadGroup; readonly threads: ReadonlyArray<TabThread["thread"]> },
  position: { readonly x: number; readonly y: number },
  close: () => void,
) => void;

/** A group's name above its threads, with the group's menu. */
function GroupHeading({
  name,
  onOpenMenu,
}: {
  readonly name: string;
  readonly onOpenMenu: (
    event: ReactMouseEvent,
    position: { readonly x: number; readonly y: number },
  ) => void;
}) {
  const gt = useGT();
  return (
    <div
      className="flex h-7.5 shrink-0 items-center gap-1 ps-2 text-xs font-medium text-nd-text-muted"
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onOpenMenu(event, { x: event.clientX, y: event.clientY });
      }}
    >
      <bdi className="min-w-0 flex-1 truncate">{name}</bdi>
      <RowButton
        aria-label={gt`Group actions for ${{ name }}`}
        aria-haspopup="menu"
        onKeyDown={openContextMenuFromKeyboard}
        onClick={(event) => {
          const bounds = event.currentTarget.getBoundingClientRect();
          onOpenMenu(event, { x: bounds.left, y: bounds.bottom });
        }}
      >
        <EllipsisIcon aria-hidden />
      </RowButton>
    </div>
  );
}

function OtherThreadRow({
  entry,
  time,
  grouped,
  tooltipOf,
  isUnread,
  onOpen,
  onContextMenu,
}: ThreadRowActions & {
  readonly entry: TabThread;
  readonly time: string;
  readonly grouped: boolean;
}) {
  const gt = useGT();
  const unread = isUnread(entry);
  const dot = useThreadDot(entry.status);
  return (
    <SharedTooltipTrigger
      side="left"
      className="whitespace-pre-line"
      label={tooltipOf(entry)}
      render={
        <ListRow
          data-other-thread={entry.thread.id}
          // A bot can have hundreds of threads: the rows out of sight skip their layout.
          className={cn(
            ROW_CLASS,
            "[contain-intrinsic-size:auto_30px] [content-visibility:auto]",
            grouped && "ps-4",
          )}
          icon={
            <span className="flex shrink-0 items-center gap-1.5">
              <ThreadDot {...dot} />
              {entry.under === null ? null : (
                <CornerDownRightIcon aria-hidden className="size-3.5 text-nd-text-muted" />
              )}
            </span>
          }
          label={
            <>
              <bdi className={cn(unread && "font-medium")}>{entry.thread.title}</bdi>
              {unread ? <span className="sr-only">, {gt`Unread`}</span> : null}
            </>
          }
          end={time}
          onClick={() => onOpen(entry)}
          onContextMenu={(event) => onContextMenu(event, entry)}
          onKeyDown={openContextMenuFromKeyboard}
        />
      }
    />
  );
}

/** Reads the settled threads that the thread list leaves out, a page at a time. */
function OlderClosedThreads({
  environmentId,
  projectIds,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectIds: ReadonlyArray<ProjectId> | null;
}) {
  const gt = useGT();
  const shells = useVisibleThreadShells();
  const shelf = useOlderSettledShelf({
    scopes: [{ environmentId, projectIds }],
    expanded: true,
    visibleCount: 0,
  });
  const left = shelf.unloadedCount(
    shells.filter(
      (thread) =>
        thread.environmentId === environmentId &&
        (projectIds === null || projectIds.includes(thread.projectId)),
    ),
  );
  if (left === 0 && !shelf.failed) return null;
  return (
    <ListRow
      className={ROW_CLASS}
      disabled={shelf.loading}
      onClick={() => {
        if (shelf.failed) shelf.retry();
        else shelf.grow(new Map([[environmentId, (shelf.pages.get(environmentId) ?? 0) + 1]]));
      }}
      icon={<ChevronDownIcon aria-hidden />}
      label={
        shelf.loading
          ? gt`Loading…`
          : shelf.failed
            ? gt`Older threads could not be loaded. Retry`
            : gt`Show older threads`
      }
    />
  );
}

function OtherThreadsList({
  threads,
  shownIds,
  botName,
  olderScope,
  finishedCount,
  onSettleFinished,
  onGroupMenu,
  onClose,
  ...rowActions
}: ThreadRowActions & {
  readonly threads: BotTabs;
  readonly shownIds: ReadonlySet<string>;
  readonly botName: string;
  readonly olderScope: {
    readonly environmentId: EnvironmentId;
    readonly projectIds: ReadonlyArray<ProjectId> | null;
  };
  readonly finishedCount: number;
  readonly onSettleFinished: () => void;
  readonly onGroupMenu: OpenGroupMenu;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const nowMinute = useNowMinute();
  const now = `${nowMinute}:00Z`;
  const [query, setQuery] = useState("");
  const [closedShown, setClosedShown] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const wanted = query.trim().toLocaleLowerCase();
  const entries: ReadonlyArray<TabThread> = closedShown
    ? threads.closed
        .filter((thread) => thread.title.toLocaleLowerCase().includes(wanted))
        .map((thread) => ({ thread, status: thread, under: null }))
    : otherThreads({ tabs: threads.tabs, subagents: threads.subagents, shownIds, query });
  const blocks = threadBlocks(entries);
  const timeOf = ({ thread }: TabThread) => {
    if (closedShown && effectiveSnoozed(thread, { now })) {
      return gt({ context: "a thread's state: put aside until later" })`Snoozed`;
    }
    const at = closedShown
      ? resolveSettledThreadTimestamp(thread)
      : resolveThreadActivityTimestamp(thread);
    return at === null
      ? ""
      : formatBotTime({
          at,
          now: Date.parse(now),
          locale,
          yesterday: gt({ context: "the day before today, in a list" })`Yesterday`,
        });
  };
  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const { key } = event;
    if (key !== "ArrowDown" && key !== "ArrowUp") return;
    const stops = [
      ...event.currentTarget.querySelectorAll<HTMLElement>("input, button:not(:disabled), a[href]"),
    ];
    const at = stops.indexOf(document.activeElement as HTMLElement);
    if (at === -1) return;
    event.preventDefault();
    stops[(at + (key === "ArrowDown" ? 1 : -1) + stops.length) % stops.length]?.focus();
  };
  const showClosed = (shown: boolean) => {
    setClosedShown(shown);
    setQuery("");
    inputRef.current?.focus();
  };
  return (
    <div className="flex w-72 max-w-[calc(100vw-1rem)] flex-col" onKeyDown={handleKeyDown}>
      <label className="flex h-9 shrink-0 items-center gap-2.5 border-b border-nd-line-selected px-3.25 text-nd-text-faint">
        <SearchIcon aria-hidden className="size-3.5 shrink-0" />
        <input
          ref={inputRef}
          autoFocus
          type="text"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            const first = blocks[0]?.entries[0];
            if (wanted !== "" && first !== undefined) rowActions.onOpen(first);
          }}
          aria-label={gt`Search threads`}
          placeholder={
            closedShown ? gt`Search settled threads` : gt`Search ${{ name: botName }}'s threads`
          }
          className="min-w-0 flex-1 truncate bg-transparent text-nd-control text-nd-text outline-none placeholder:text-nd-text-muted"
        />
      </label>
      <div
        role="group"
        aria-label={closedShown ? gt`Settled threads` : gt`Other threads`}
        className="flex max-h-75 flex-col overflow-y-auto p-1.25"
      >
        {blocks.map(({ group, entries: members }) => {
          const rows = members.map((entry) => (
            <OtherThreadRow
              key={entry.thread.id}
              entry={entry}
              time={timeOf(entry)}
              grouped={group !== null}
              {...rowActions}
            />
          ));
          if (group === null) return rows;
          return (
            <div key={group.id} role="group" aria-label={group.name} className="flex flex-col">
              <GroupHeading
                name={group.name}
                onOpenMenu={(event, position) => {
                  // The whole group, not only the threads a search has left.
                  const threadsOf = closedShown
                    ? threads.closed
                    : threads.tabs.map(({ thread }) => thread);
                  onGroupMenu(
                    event,
                    { group, threads: threadsOf.filter((thread) => thread.group?.id === group.id) },
                    position,
                    onClose,
                  );
                }}
              />
              {rows}
            </div>
          );
        })}
        {entries.length > 0 ? null : (
          <p className="px-2 py-1.5 text-nd-control text-nd-text-muted">
            {wanted !== ""
              ? gt`No thread has this name.`
              : closedShown
                ? gt`No settled threads.`
                : gt`All your threads are in tabs.`}
          </p>
        )}
        {closedShown ? <OlderClosedThreads {...olderScope} /> : null}
      </div>
      <div className="mx-3.25 h-px shrink-0 bg-nd-line-selected" />
      <div className="flex shrink-0 flex-col p-1.25">
        {closedShown ? (
          <ListRow
            className={ROW_CLASS}
            icon={<ArchiveIcon aria-hidden />}
            label={gt`Archived threads`}
            render={<Link to="/settings/archived" onClick={onClose} />}
          />
        ) : finishedCount > 0 ? (
          <ListRow
            className={ROW_CLASS}
            icon={<ArchiveIcon aria-hidden />}
            label={gt`${plural(
              { count: finishedCount },
              {
                "=1": "Settle the finished thread",
                other: part`Settle the ${{ count: finishedCount }} finished threads`,
              },
            )}`}
            onClick={onSettleFinished}
          />
        ) : null}
        <ListRow
          className={ROW_CLASS}
          icon={<HistoryIcon aria-hidden />}
          label={closedShown ? gt`Back to open threads` : gt`See settled threads`}
          onClick={() => showClosed(!closedShown)}
        />
      </div>
    </div>
  );
}

/** "⌄": the bot's threads that have no tab in the row, the closed ones, and a search in them all. */
export function OtherThreads({
  waitingCount,
  onOpen,
  onSettleFinished,
  ...list
}: Omit<Parameters<typeof OtherThreadsList>[0], "onClose"> & {
  /** The threads out of the row that wait for the user. */
  readonly waitingCount: number;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  // Going to a thread gives the focus to its composer; closing the list gives it back to "⌄".
  const leavingRef = useRef(false);
  const label = gt`Other threads`;
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        leavingRef.current = false;
        setOpen(next);
      }}
    >
      <SharedTooltipTrigger
        label={label}
        render={
          <PopoverTrigger
            render={<RowButton />}
            aria-label={
              waitingCount === 0
                ? label
                : gt`Other threads, ${{ count: waitingCount }} waiting for your answer`
            }
          />
        }
      >
        <ChevronDownIcon aria-hidden />
        {waitingCount === 0 ? null : (
          <span
            aria-hidden
            data-threads-waiting
            className="absolute top-0.5 right-0.5 size-1.75 rounded-full bg-nd-badge ring-2 ring-nd-canvas"
          />
        )}
      </SharedTooltipTrigger>
      <PopoverPopup
        align="start"
        sideOffset={6}
        padding="none"
        aria-label={label}
        finalFocus={() => !leavingRef.current}
      >
        <OtherThreadsList
          {...list}
          onOpen={(entry) => {
            leavingRef.current = true;
            setOpen(false);
            onOpen(entry);
          }}
          onSettleFinished={() => {
            setOpen(false);
            onSettleFinished();
          }}
          onClose={() => {
            leavingRef.current = true;
            setOpen(false);
          }}
        />
      </PopoverPopup>
    </Popover>
  );
}
