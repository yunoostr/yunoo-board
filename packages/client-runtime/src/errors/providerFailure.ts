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
