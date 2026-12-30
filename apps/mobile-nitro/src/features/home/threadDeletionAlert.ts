import type { EnvironmentThreadShell } from "@yunoo/client-runtime/state/shell";
import {
  type WorkingCopiesOutcome,
  workingCopiesAlert,
} from "@yunoo/client-runtime/state/thread-deletion";
import { msg } from "gt-i18n";

import { m } from "../../i18n/messages.ts";
import { threadDeletionCopies } from "../../state/threadDeletionCopies.ts";
import { alert, confirmAlert, showAlert } from "../../ui/uikit.ts";

/**
 * Asks to delete threads, with the outcome for their working copies. Resolves the copies to delete
 * too, or null when the person cancels.
 */
export async function askThreadDeletion(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  question: { readonly title: string; readonly message: string },
): Promise<WorkingCopiesOutcome["offers"] | null> {
  const outcome = await threadDeletionCopies.read(threads);
  const copies = outcome && workingCopiesAlert(outcome, threads.length > 1, m);
  const message = [question.message, copies?.message].filter(Boolean).join("\n\n");
  const confirmTitle = m(msg({ context: "verb, confirms deleting a thread" })`Delete`);
  if (outcome === null || !copies?.deleteTooText) {
    const confirmed = await confirmAlert({
      title: question.title,
      message,
      confirmTitle,
      destructive: true,
    });
    return confirmed ? [] : null;
  }
  const index = await showAlert(question.title, message, [
    { title: m(msg("Cancel")), style: "cancel" },
    { title: confirmTitle, style: "destructive" },
    { title: copies.deleteTooText, style: "destructive" },
  ]);
  return index === 2 ? outcome.offers : index === 1 ? [] : null;
}

/** Once their threads are deleted. */
export async function removeChosenCopies(copies: WorkingCopiesOutcome["offers"]) {
  if (await threadDeletionCopies.remove(copies)) return;
  alert(
    m(msg("Working copies may remain")),
    m(
      msg(
        "The threads are deleted, but the machine did not confirm that it deletes their working copies.",
      ),
    ),
  );
}
