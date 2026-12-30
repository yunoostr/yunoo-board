import type { EnvironmentThreadShell } from "@yunoo/client-runtime/state/models";
import { resolveWorktreeCleanup } from "@yunoo/shared/projectSettings";
import { msg } from "gt-react";

import { m } from "./i18n/messages";
import { appAtomRegistry } from "./rpc/atomRegistry";
import { environmentServerConfigsAtom } from "./state/server";

/** Asks to archive a thread, and says that its working copy stays and until when. */
export function threadArchiveQuestion(
  thread: Pick<EnvironmentThreadShell, "environmentId" | "projectId" | "title" | "worktreePath">,
): string {
  const lines = [
    m(msg`Archive thread "${{ title: thread.title }}"?`),
    m(msg("The conversation moves to the archive. You can bring it back from Settings.")),
  ];
  if (thread.worktreePath !== null) {
    const settings = appAtomRegistry
      .get(environmentServerConfigsAtom)
      .get(thread.environmentId)?.settings;
    const rules =
      settings === undefined ? null : resolveWorktreeCleanup(settings, thread.projectId);
    const cleaned =
      rules !== null &&
      (rules.worktreeOnMerge ||
        rules.worktreeUnchanged ||
        rules.worktreeAfterDays !== null ||
        rules.worktreeSettledAfterDays !== null);
    lines.push(
      cleaned
        ? m(
            msg(
              "The working copy stays: archiving never deletes it. Your cleanup rules may delete it later, once its work is sent.",
            ),
          )
        : m(msg("The working copy stays: archiving never deletes it.")),
    );
  }
  return lines.join("\n");
}
