import * as Effect from "effect/Effect";

/**
 * Each of Yunoo's MCP tools, for a bot under protection: `allowed`, `botThreads` (allowed when
 * every thread it names is a bot's, so a bot's text never reaches an agent running as the owner),
 * or refused with why. A tool missing here is refused, and a test fails until it is classified.
 */
type BotToolRule = "allowed" | "botThreads" | { readonly refused: string };

const ownerRun = { refused: "it would run under the owner's account" };
const ownerThread = { refused: "it would change a thread that runs as the owner" };
const settings = { refused: "it changes Yunoo's settings, which the owner decides" };
const browser = { refused: "the browser and devices run under the owner's account" };

export const BOT_TOOLS: Readonly<Record<string, BotToolRule>> = {
  // Threads, tasks and schedules: what a bot opens is a bot's thread (botId is inherited).
  orchestrator_capabilities: "allowed",
  delegate_task: "allowed",
  task_status: "allowed",
  task_cancel: "allowed",
  yunoo_background_wait: "allowed",
  schedule_task: "allowed",
  list_scheduled_tasks: "allowed",
  delete_scheduled_task: "allowed",
  run_scheduled_task_now: "allowed",
  request_secret: "allowed",
  create_threads: "allowed",
  yunoo_thread_launch: "allowed",
  yunoo_thread_list: "allowed",
  yunoo_thread_read: "allowed",
  yunoo_thread_wait: "allowed",
  yunoo_thread_search: "allowed",
  yunoo_submit_output: "allowed",
  yunoo_thread_send: "botThreads",
  yunoo_thread_update: "botThreads",
  yunoo_thread_interrupt: "botThreads",
  yunoo_thread_force_stop: "botThreads",
  yunoo_thread_organize: "botThreads",
  yunoo_thread_group: "botThreads",
  yunoo_queue: "botThreads",
  yunoo_pending_request: "botThreads",
  yunoo_thread_send_attachments: "botThreads",
  yunoo_workflow_stop: "botThreads",
  yunoo_thread_configure: ownerThread,
  yunoo_thread_transfer: ownerThread,
  yunoo_thread_import: ownerThread,
  yunoo_thread_handoff: ownerThread,
  yunoo_workflow: { refused: "workflows aren't open to protected bots yet" },
  // Projects and worktrees.
  yunoo_project_list: "allowed",
  yunoo_project_read: "allowed",
  yunoo_project_create: ownerRun,
  yunoo_project_clone: ownerRun,
  yunoo_project_update: ownerRun,
  yunoo_project_delete: ownerRun,
  yunoo_worktree_status: "allowed",
  yunoo_worktree_list: "allowed",
  yunoo_worktree_handoff: ownerRun,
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
  yunoo_attachment_discard: "allowed",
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
  // On the owner's accounts, with the rules each already has.
  apps_tools: "allowed",
  apps_call: "allowed",
  send_to_bot: "allowed",
  list_issues: "allowed",
  read_issue: "allowed",
  create_issue: "allowed",
  comment_on_issue: "allowed",
  set_issue_state: "allowed",
  link_issue: "allowed",
  unlink_issue: "allowed",
  list_thread_issues: "allowed",
  yunoo_issues: "allowed",
  link_pull_request: "allowed",
  link_pull_requests: "allowed",
  unlink_pull_request: "allowed",
  unlink_pull_requests: "allowed",
  list_thread_pull_requests: "allowed",
  watch_pull_request: "allowed",
  unwatch_pull_request: "allowed",
  write_pull_request_guides: "allowed",
  read_pull_request_guide: "allowed",
  pull_request_read: "allowed",
  pull_request_list: "allowed",
  pull_request_create: "allowed",
  pull_request_update: "allowed",
  pull_request_respond: "allowed",
  pull_request_review: "allowed",
  pull_request_merge: "allowed",
  ci_logs: "allowed",
  ci_rerun: "allowed",
  // Finding and calling tools: the call it makes is checked by its own name.
  tool_search: "allowed",
  tool_call: "allowed",
};

const THREAD_KEYS = ["threadId", "threadIds", "targetThreadId", "sourceThreadId"] as const;

const namedThreads = (args: Readonly<Record<string, unknown>>) =>
  THREAD_KEYS.flatMap((key) => {
    const value = args[key];
    if (typeof value === "string") return [value];
    return Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];
  });

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Why a protected bot's call is refused, in one sentence, or undefined when it may go on.
 * `environmentId` is the caller's environment; `isBotThread` reads a thread it names.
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
  if (typeof rule === "object") return refuse(rule.refused);
  const args = isRecord(input.args) ? input.args : {};
  const environment = args["environmentId"];
  if (environment !== undefined && environment !== input.environmentId) {
    return refuse("a protected bot works in this Yunoo only");
  }
  if (rule === "botThreads") {
    for (const threadId of namedThreads(args)) {
      if (!(yield* input.isBotThread(threadId))) return refuse(ownerThread.refused);
    }
  }
  return undefined;
});
