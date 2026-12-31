import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as BotAccount from "./BotAccount.ts";

/**
 * Each of Yunoo's MCP tools, for a bot under protection: `allowed`, a rule naming the arguments
 * that carry its targets, or refused with why. A tool missing here is refused; a test fails until
 * every tool has a rule and every argument naming a thread, task or run is covered by one.
 */
type BotToolRule =
  | "allowed"
  | {
      /** Arguments naming threads: each must be a bot's thread, not running as the owner. */
      readonly threads?: ReadonlyArray<string>;
      /** Arguments the handler checks itself: it takes only the caller's own tasks, the runs of the thread a `threads` argument names, or a bot's threads (`protectedCaller`). */
      readonly own?: ReadonlyArray<string>;
      /** Arguments naming the provider's objects (a GitHub review thread) or a linked environment's, not Yunoo's here. */
      readonly external?: ReadonlyArray<string>;
      /** Refused when this argument has this value. */
      readonly refusedIf?: { readonly arg: string; readonly value: string; readonly why: string };
    }
  | { readonly refused: string };

const ownerRun = { refused: "it would run under the owner's account" };
const ownerThread = { refused: "it would change a thread that runs as the owner" };
const settings = { refused: "it changes Yunoo's settings, which the owner decides" };
const browser = { refused: "the browser and devices run under the owner's account" };
const git = {
  refused: "it handles worktrees and pull requests from Yunoo, which bots can't yet",
};
const workflows = { refused: "workflows aren't open to protected bots yet" };
const threadArgs = { threads: ["threadId"] };

export const BOT_TOOLS: Readonly<Record<string, BotToolRule>> = {
  // Threads and tasks: a protected bot reads, writes to and stops bots' threads only.
  orchestrator_capabilities: "allowed",
  // A new thread is a bot's, in a worktree of the bots' copy (`protectedPlacement`).
  delegate_task: "allowed",
  task_status: { own: ["taskId"] },
  task_cancel: { own: ["taskId"] },
  yunoo_background_wait: { own: ["taskIds"] },
  schedule_task: { own: ["scheduledTaskId"] },
  list_scheduled_tasks: { own: ["scheduledTaskId"] },
  delete_scheduled_task: { own: ["taskId", "scheduledTaskId"] },
  run_scheduled_task_now: { own: ["taskId"] },
  request_secret: "allowed",
  create_threads: { own: ["after"] },
  // Both name a linked environment's thread and run, which the handler reads from a link only.
  yunoo_thread_launch: { external: ["threadId", "runId"] },
  yunoo_thread_list: "allowed",
  yunoo_thread_search: "allowed",
  yunoo_thread_read: { threads: ["threadId"], own: ["itemId"] },
  yunoo_thread_wait: { threads: ["threadId"], own: ["runId"] },
  yunoo_submit_output: "allowed",
  yunoo_thread_send: threadArgs,
  yunoo_thread_update: threadArgs,
  yunoo_thread_interrupt: { threads: ["threadId"], own: ["runId"] },
  yunoo_thread_force_stop: { threads: ["threadId"], own: ["runId"] },
  yunoo_thread_organize: { threads: ["threadId", "threadIds", "after"] },
  yunoo_thread_group: {
    threads: ["threadId", "threadIds"],
    refusedIf: {
      arg: "action",
      value: "rename",
      why: "a group can hold threads that run as the owner",
    },
  },
  yunoo_queue: { threads: ["threadId"], own: ["queuedRunId", "beforeRunId", "targetRunId"] },
  yunoo_pending_request: { threads: ["threadId"], own: ["requestId"] },
  yunoo_thread_send_attachments: threadArgs,
  yunoo_thread_configure: ownerThread,
  yunoo_thread_transfer: ownerThread,
  yunoo_thread_import: ownerThread,
  yunoo_thread_handoff: ownerThread,
  yunoo_workflow: workflows,
  yunoo_workflow_stop: workflows,
  // Projects and worktrees.
  yunoo_project_list: "allowed",
  yunoo_project_read: "allowed",
  yunoo_project_create: ownerRun,
  yunoo_project_clone: ownerRun,
  yunoo_project_update: ownerRun,
  yunoo_project_delete: ownerRun,
  yunoo_worktree_status: git,
  yunoo_worktree_list: git,
  yunoo_worktree_handoff: git,
  // The browser and devices.
  preview_status: browser,
  preview_open: browser,
  preview_dialog: browser,
  preview_navigate: browser,
  preview_resize: browser,
  preview_set_appearance: browser,
  preview_snapshot: browser,
  preview_act: browser,
  preview_evaluate: browser,
  preview_wait_for: browser,
  preview_recording_start: browser,
  preview_recording_stop: browser,
  yunoo_preview_list: browser,
  yunoo_preview_close: browser,
  device_list: browser,
  device_open: browser,
  device_screenshot: browser,
  device_close: browser,
  // Their handler reads a named file as the bots' account, and no local image.
  html_preview: "allowed",
  html_render: "allowed",
  // Files the bot sends: it uploads them itself.
  yunoo_attachment_prepare_upload: "allowed",
  // Its handler discards only an upload the caller prepared.
  yunoo_attachment_discard: { own: ["attachmentId"] },
  send_to_user: "allowed",
  remember: "allowed",
  // Settings.
  yunoo_environment_read: "allowed",
  yunoo_environment_links: "allowed",
  yunoo_mcp_servers_read: "allowed",
  yunoo_theme_read: "allowed",
  yunoo_environment_preferences_update: settings,
  yunoo_mcp_server_update: settings,
  yunoo_environment_link: settings,
  yunoo_environment_unlink: settings,
  yunoo_theme_set: settings,
  // On the owner's accounts, through the APIs, with the rules each already has. A reply to a
  // bot's message is checked by its handler.
  apps_tools: "allowed",
  apps_call: "allowed",
  send_to_bot: threadArgs,
  // The server makes the bot, as when the owner does; its service checks the right and the turn.
  create_bot: "allowed",
  // Its own thread's design file or its project's, as the service checks: they name no other.
  design_list: "allowed",
  design_read: "allowed",
  design_look: "allowed",
  design_create: "allowed",
  design_update: "allowed",
  design_move: "allowed",
  design_delete: "allowed",
  show: "allowed",
  list_issues: "allowed",
  read_issue: "allowed",
  create_issue: "allowed",
  comment_on_issue: "allowed",
  set_issue_state: "allowed",
  link_issue: threadArgs,
  unlink_issue: threadArgs,
  list_thread_issues: threadArgs,
  yunoo_issues: "allowed",
  // It prepares and tries, writing nothing; only the owner makes any of it run.
  yunoo_automations: "allowed",
  link_pull_request: threadArgs,
  link_pull_requests: threadArgs,
  unlink_pull_request: threadArgs,
  unlink_pull_requests: threadArgs,
  list_thread_pull_requests: threadArgs,
  watch_pull_request: threadArgs,
  unwatch_pull_request: threadArgs,
  write_pull_request_guides: "allowed",
  read_pull_request_guide: "allowed",
  pull_request_read: git,
  pull_request_list: "allowed",
  pull_request_create: git,
  pull_request_update: threadArgs,
  pull_request_respond: { threads: ["threadId"], external: ["reviewThreadId"] },
  pull_request_review: threadArgs,
  pull_request_merge: threadArgs,
  ci_logs: threadArgs,
  ci_rerun: threadArgs,
  // Finding and calling tools: the call it makes is checked by its own name.
  tool_search: "allowed",
  tool_call: "allowed",
};

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

/**
 * Every key and value at any depth of a call's arguments, text holding a JSON object or list read
 * as the tool's schema would read it.
 */
const entries = (value: unknown): ReadonlyArray<readonly [string, unknown]> => {
  if (typeof value === "string") {
    const text = value.trim();
    return text.startsWith("{") || text.startsWith("[") ? entries(parseJson(text)) : [];
  }
  if (Array.isArray(value)) return value.flatMap(entries);
  if (!isRecord(value)) return [];
  return Object.entries(value).flatMap(([key, item]) => [[key, item] as const, ...entries(item)]);
};

const named = (value: unknown): ReadonlyArray<string> =>
  typeof value === "string"
    ? [value]
    : Array.isArray(value)
      ? value.filter((item): item is string => typeof item === "string")
      : [];

/**
 * Why a protected bot's call is refused, in one sentence, or undefined when it may go on.
 * `environmentId` is the caller's environment; `isBotThread` tells a bot's thread that doesn't run
 * as the owner.
 */
export const botToolRefusal = Effect.fn("botToolRefusal")(function* (input: {
  readonly tool: string;
  readonly args: unknown;
  readonly environmentId: string;
  readonly isBotThread: (threadId: string) => Effect.Effect<boolean>;
}) {
  const refuse = (why: string) => `Protection is on: ${input.tool} is refused, as ${why}.`;
  const rule = BOT_TOOLS[input.tool];
  if (rule === undefined) return refuse("it isn't on the list of tools a protected bot may use");
  if (rule !== "allowed" && "refused" in rule) return refuse(rule.refused);
  const all = entries(input.args);
  for (const [key, value] of all) {
    if (key === "environmentId" && value !== undefined && value !== input.environmentId) {
      return refuse("a protected bot works in this Yunoo only");
    }
  }
  if (rule === "allowed") return undefined;
  const refusedIf = rule.refusedIf;
  if (refusedIf !== undefined) {
    if (all.some(([key, value]) => key === refusedIf.arg && value === refusedIf.value)) {
      return refuse(refusedIf.why);
    }
  }
  for (const [key, value] of all) {
    if (!(rule.threads ?? []).includes(key)) continue;
    for (const threadId of named(value)) {
      if (!(yield* input.isBotThread(threadId))) return refuse(ownerThread.refused);
    }
  }
  return undefined;
});

/** Whether a thread's agent runs as the bots' account when it opens with protection on. */
export const isBotThread = (thread: { readonly botId?: unknown; readonly originBot?: unknown }) =>
  thread.botId !== undefined || thread.originBot !== undefined;

/**
 * Whether a thread counts as a bot's now: its bot or the bot it was opened for, and no live session
 * under the owner's account (one opened before protection). With no session, it opens as the bots'.
 */
export const isBotThreadNow = (
  shell: { readonly botId?: unknown; readonly originBot?: unknown } | null,
  runsAsOwner: boolean,
) => shell !== null && isBotThread(shell) && !runsAsOwner;

/**
 * For a handler called by a bot under protection: whether a thread is one it may see, the same
 * threads the guard lets it name. Undefined for any other caller, who sees what it saw before.
 */
export const protectedCaller = Effect.fn("protect.protectedCaller")(function* (
  threadId: string | undefined,
) {
  const account = Option.getOrUndefined(yield* Effect.serviceOption(BotAccount.BotAccount));
  if (account === undefined || threadId === undefined || !account.bound(threadId)) return undefined;
  return (shell: { readonly id: string; readonly botId?: unknown; readonly originBot?: unknown }) =>
    isBotThreadNow(shell, account.runsAsOwner(shell.id));
});

/** The argument names a rule checks, for the test that every target argument is checked. */
export const checkedArgs = (rule: BotToolRule): ReadonlyArray<string> =>
  rule === "allowed" || "refused" in rule
    ? []
    : [...(rule.threads ?? []), ...(rule.own ?? []), ...(rule.external ?? [])];
