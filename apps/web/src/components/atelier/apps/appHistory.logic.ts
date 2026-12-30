import { type AppHistory, type AppHistoryCall, BotId } from "@yunoo/contracts";
import * as Schema from "effect/Schema";

import { type ReadAbility, readAbilities, writeAbilities } from "./appActions.logic";

/** What a line says the bot did. `tool` names the app's action itself, `unknown` cannot. */
export type CallAct =
  | "search"
  | "channel"
  | "made"
  | "messages"
  | "files"
  | "events"
  | "contacts"
  | "tasks"
  | "send"
  | "draft"
  | "create"
  | "change"
  | "delete"
  | "tool"
  | "unknown";

const READ_ACTS: Partial<Record<ReadAbility, CallAct>> = {
  messages: "messages",
  drafts: "messages",
  files: "files",
  pages: "files",
  attachments: "files",
  events: "events",
  contacts: "contacts",
  customers: "contacts",
  tasks: "tasks",
  projects: "tasks",
};
// Of an action that does several, the one that matters most to whoever reads the line.
const WRITE_ACTS = ["delete", "send", "draft", "create", "change"] as const;

export function callAct(call: Pick<AppHistoryCall, "app" | "tool" | "label">): CallAct {
  const { label, tool } = call;
  if (label?.kind === "search") return "search";
  if (label?.kind === "channel") return "channel";
  if (label?.kind === "title") return "made";
  if (tool === null) return "unknown";
  const app = call.app ?? "";
  if (tool.kind === "read") {
    const about = readAbilities([tool], app).shown[0];
    return (about === undefined ? undefined : READ_ACTS[about]) ?? "tool";
  }
  const does = writeAbilities([tool], app).shown;
  return WRITE_ACTS.find((act) => does.includes(act)) ?? "tool";
}

export type HistoryLines = Pick<AppHistory, "calls" | "next">;

/**
 * The first page, read again and again, on top of the older ones already loaded. Null keeps the
 * first page alone: nothing in common means the history was erased, or that lines are missing in
 * between.
 */
export function joinHistory(latest: HistoryLines, older: HistoryLines | null): HistoryLines {
  if (older === null) return latest;
  const known = new Set(older.calls.map((call) => call.id));
  if (!latest.calls.some((call) => known.has(call.id))) return latest;
  const calls = new Map([...older.calls, ...latest.calls].map((call) => [call.id, call]));
  const newestFirst = (a: AppHistoryCall, b: AppHistoryCall) =>
    a.at === b.at ? (a.id < b.id ? 1 : -1) : a.at < b.at ? 1 : -1;
  return {
    calls: [...calls.values()].sort(newestFirst),
    ...(older.next === undefined ? {} : { next: older.next }),
  };
}

export interface HistoryDay {
  /** Midnight of that day, here. */
  readonly start: number;
  readonly calls: ReadonlyArray<AppHistoryCall>;
}

export function byDay(calls: ReadonlyArray<AppHistoryCall>): ReadonlyArray<HistoryDay> {
  const days: Array<{ start: number; calls: Array<AppHistoryCall> }> = [];
  for (const call of calls) {
    const start = new Date(call.at).setHours(0, 0, 0, 0);
    const day = days.at(-1);
    if (day?.start === start) day.calls.push(call);
    else days.push({ start, calls: [call] });
  }
  return days;
}

/** How many days ago a day was; its hours do not count, nor does a change of clocks. */
export const daysAgo = (start: number, now: number) =>
  Math.round((new Date(now).setHours(0, 0, 0, 0) - start) / 86_400_000);

/** What the address of the history page asks for. */
export interface AppHistorySearch {
  readonly env?: string | undefined;
  readonly bot?: BotId | undefined;
  readonly app?: string | undefined;
}

const isBotId = Schema.is(BotId);
const SEARCH_MAX = 200;
const searchText = (value: unknown) =>
  typeof value === "string" && value !== "" ? value.slice(0, SEARCH_MAX) : undefined;

/** Leaves out what an address typed by hand cannot mean. */
export const historySearch = (raw: Record<string, unknown>): AppHistorySearch => ({
  env: searchText(raw.env),
  bot: isBotId(raw.bot) ? raw.bot : undefined,
  app: searchText(raw.app),
});
