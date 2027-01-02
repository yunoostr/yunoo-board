import {
  BOT_OWNERS_FOLDER_ERROR_CODE,
  BOTS_SIGN_IN_ERROR_CODES,
  type BotsAgent,
  THREAD_GIVEN_SUMMARY,
} from "@yunoo/contracts";
import { type M, mFallback, msg } from "gt-i18n";

const AGENT_NAMES: Readonly<Record<BotsAgent, string>> = { claude: "Claude Code", codex: "Codex" };

/** The agent a protected bot's turn had no working sign-in to, by the failure's code. */
function botsSignInAgent(code: string | null | undefined): BotsAgent | undefined {
  if (code === BOTS_SIGN_IN_ERROR_CODES.claude) return "claude";
  return code === BOTS_SIGN_IN_ERROR_CODES.codex ? "codex" : undefined;
}

/**
 * What to show for a failed turn: the clients' own words for a code they know, otherwise the
 * server's message.
 */
export function providerFailureMessage(
  failure: { readonly code?: string | null | undefined; readonly message: string },
  resolve: M = mFallback,
): string {
  const agent = botsSignInAgent(failure.code);
  if (agent !== undefined) {
    return resolve(
      msg`With protection, bots use their own sign-in to ${{ agent: AGENT_NAMES[agent] }}. It is missing or has expired, so this bot can't work. Run ${{ command: `yunoo protect login ${agent}` }} on the machine Yunoo runs on, then send your message again.`,
    );
  }
  return failure.code === BOT_OWNERS_FOLDER_ERROR_CODE
    ? resolve(
        msg(
          "With protection, a bot works only in its own copy of a project. This thread is open in one of your folders, so the bot didn't start. To continue, start a new thread with this bot in the project and choose a new worktree: it works in its copy, and your uncommitted changes stay in your folder.",
        ),
      )
    : failure.message;
}

/** Titles the server writes in English. Any other one is a provider's own words. */
const PROVIDER_ERROR_TITLES: Readonly<Record<string, string>> = {
  "Provider error": msg("Provider error"),
  "Usage limit reached": msg("Usage limit reached"),
  "Workspace preparation failed": msg("Workspace preparation failed"),
  "Answer delivery not confirmed": msg("Answer delivery not confirmed"),
};

/** An error's title in the active language when the server wrote it, as written otherwise. */
export function providerErrorTitle(
  title: string | null | undefined,
  resolve: M = mFallback,
): string {
  const written = title?.trim() || "Provider error";
  const known = PROVIDER_ERROR_TITLES[written];
  return known === undefined ? written : resolve(known);
}

/** The lines the server writes in English on what opens a run. */
const NOTIFICATION_SUMMARIES: ReadonlyMap<string, string> = new Map([
  // A run started by "Retry" or "Resume".
  ["Resumed thread", msg("Work resumed")],
  [THREAD_GIVEN_SUMMARY, msg("Yunoo asked the bot where the work stands")],
]);

/** What opens a run, in the active language when the server wrote it, as written otherwise. */
export function notificationSummary(summary: string, resolve: M = mFallback): string {
  const known = NOTIFICATION_SUMMARIES.get(summary);
  return known === undefined ? summary : resolve(known);
}
