import type { MenuAction } from "@react-native-menu/menu";
import { type BotTask, taskDotThread } from "@yunoo/client-runtime/state/botStatus";
import { resolveThreadDot } from "@yunoo/client-runtime/state/thread-dot";
import { effectiveSnoozed } from "@yunoo/client-runtime/state/thread-settled";
import type { ThreadId } from "@yunoo/contracts";

/** Threads listed before the older ones: they fit a phone without scrolling. */
const RECENT_COUNT = 8;

/** Whether the thread is closed or snoozed. */
export function threadPutAway(thread: BotTask["thread"], now: string) {
  return {
    settled: thread.settledOverride === "settled",
    snoozed: effectiveSnoozed(thread, { now }),
  };
}

/**
 * A thread that is at work or waits for the user never hides behind a count, nor does one that
 * failed until it is closed or snoozed.
 */
export function threadStaysInSight(
  task: BotTask,
  openThreadId: ThreadId | null,
  now: string,
): boolean {
  if (task.thread.id === openThreadId) return true;
  const { dot } = resolveThreadDot(taskDotThread(task));
  if (dot === "input" || dot === "working" || dot === "queued") return true;
  const { settled, snoozed } = threadPutAway(task.thread, now);
  return dot === "failed" && !settled && !snoozed;
}

/** The threads to show at once, and those behind "older threads"; both keep the order given. */
export function splitBotThreads(
  tasks: ReadonlyArray<BotTask>,
  openThreadId: ThreadId | null,
  now: string,
): { readonly recent: ReadonlyArray<BotTask>; readonly older: ReadonlyArray<BotTask> } {
  const recent: Array<BotTask> = [];
  const older: Array<BotTask> = [];
  for (const task of tasks) {
    const { settled, snoozed } = threadPutAway(task.thread, now);
    const listed = !settled && !snoozed && recent.length < RECENT_COUNT;
    (listed || threadStaysInSight(task, openThreadId, now) ? recent : older).push(task);
  }
  return { recent, older };
}

type Titles = Readonly<Record<"copy" | "move" | "more", string>>;

const FIRST = ["rename", "pin", "unpin", "mark-unread"];
const STATE = ["settle", "unsettle", "unsnooze", "snooze"];
const COPY = ["copy-thread", "copy-thread-id"];
const LAST = ["archive", "delete"];

const isMove = (id: string) =>
  id.startsWith("group") || id === "move-workspace" || id === "continue-elsewhere";

/** The menu without the levels that only save room in a native one. */
const flat = (actions: ReadonlyArray<MenuAction>): ReadonlyArray<MenuAction> =>
  actions.flatMap((action) =>
    action.subactions &&
    (action.id === "more" || action.id === "arrange-menu" || action.displayInline)
      ? flat(action.subactions)
      : [action],
  );

/** Several actions behind one row, or the only one as it is. */
const gathered = (id: keyof Titles, titles: Titles, actions: ReadonlyArray<MenuAction>) =>
  actions.length < 2 ? actions : [{ id, title: titles[id], subactions: [...actions] }];

/**
 * A thread's menu as the parts of a sheet. An action it does not know goes under "More", so none
 * gets lost; only the selection of several threads is left out, as the sheet has none.
 */
export function threadActionParts(
  menu: ReadonlyArray<MenuAction>,
  titles: Titles,
): ReadonlyArray<ReadonlyArray<MenuAction>> {
  const actions = flat(menu).filter(({ id }) => id !== "select");
  const named = (ids: ReadonlyArray<string>) =>
    ids.flatMap((id) => actions.find((action) => action.id === id) ?? []);
  const known = new Set([...FIRST, ...STATE, ...COPY, ...LAST]);
  const others = actions.filter(({ id }) => !known.has(id ?? ""));
  return [
    [...named(FIRST), ...named(STATE)],
    [
      ...gathered("copy", titles, named(COPY)),
      ...gathered(
        "move",
        titles,
        others.filter(({ id }) => isMove(id ?? "")),
      ),
      ...gathered(
        "more",
        titles,
        others.filter(({ id }) => !isMove(id ?? "")),
      ),
    ],
    named(LAST),
  ].filter((part) => part.length > 0);
}

/** What one row of the menu opens. */
export const submenuOf = (action: MenuAction): ReadonlyArray<MenuAction> | null =>
  action.subactions === undefined ? null : flat(action.subactions);
