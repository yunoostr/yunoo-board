import type { Bot, YunooIssue, YunooIssueStatus } from "@yunoo/contracts";
import { useGT } from "gt-react";

import { requestConfirmDialog } from "~/confirmDialog";
import { useYunooIssueLabels } from "./useYunooIssueLabels";
import { stopsBotTask } from "@yunoo/client-runtime/yunoo-issues";

/** Asks before a status change that ends the work of the bot assigned to the issue. */
export function useConfirmYunooIssueStatus() {
  const gt = useGT();
  const statuses = useYunooIssueLabels().status;
  /** `bots` are those of the issue's environment: it names the one whose task stops. */
  return async (
    issue: YunooIssue,
    status: YunooIssueStatus,
    bots: ReadonlyArray<Bot>,
  ): Promise<boolean> => {
    if (!stopsBotTask(issue, status)) return true;
    const { assignee } = issue;
    const name =
      (assignee?.type === "bot"
        ? bots.find((bot) => bot.id === assignee.botId)?.name
        : undefined) ?? gt`The bot`;
    const confirmed = await requestConfirmDialog(
      gt`Move ${{ identifier: issue.identifier }} to ${{ status: statuses[status] }}?
${{ name }}'s task on this issue stops.`,
      { variant: "destructive" },
    );
    return confirmed === true;
  };
}
