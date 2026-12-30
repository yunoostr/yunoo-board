import type { EnvironmentId, YunooIssue, YunooIssueUpdateInput } from "@yunoo/contracts";
import { useBlocker } from "@tanstack/react-router";
import { useGT } from "gt-react";

import { requestConfirmDialog } from "~/confirmDialog";
import { useAtomCommand } from "~/state/use-atom-command";
import { yunooIssueEnvironment } from "~/state/yunooIssues";
import { useAutosavedText } from "./useAutosavedText";

/** Changes to an open issue: its fields at once, its title and its description as they are typed. */
export function useYunooIssueEditing(environmentId: EnvironmentId, issue: YunooIssue) {
  const gt = useGT();
  const update = useAtomCommand(yunooIssueEnvironment.update);
  const patch = async (fields: Partial<YunooIssueUpdateInput>) => {
    const result = await update({
      environmentId,
      input: { id: issue.id, ...fields },
    });
    return result._tag === "Success";
  };
  const title = useAutosavedText(issue.title, async (text) =>
    text.trim() === "" ? true : patch({ title: text.trim() }),
  );
  const description = useAutosavedText(issue.description, (text) => patch({ description: text }));
  const unsaved = title.failed || description.failed;
  // Leaving with text that never reached the server, by a link or by closing the tab, asks first.
  useBlocker({
    shouldBlockFn: async () =>
      unsaved &&
      !(await (requestConfirmDialog(
        gt`Leave without saving? The changes to this issue that failed to save are lost.`,
        { variant: "destructive" },
      ) ?? Promise.resolve(false))),
    enableBeforeUnload: () => unsaved,
  });
  return { patch, title, description };
}
