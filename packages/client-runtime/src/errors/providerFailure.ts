import { BOT_OWNERS_FOLDER_ERROR_CODE } from "@yunoo/contracts";
import { type M, mFallback, msg } from "gt-i18n";

/**
 * What to show for a failed turn: the clients' own words for a code they know, otherwise the
 * server's message.
 */
export function providerFailureMessage(
  failure: { readonly code?: string | null | undefined; readonly message: string },
  resolve: M = mFallback,
): string {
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

/** The line a run started by "Retry" or "Resume" opens with. The server writes it in English. */
export function notificationSummary(summary: string, resolve: M = mFallback): string {
  return summary === "Resumed thread" ? resolve(msg("Work resumed")) : summary;
}
