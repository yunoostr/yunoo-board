import type { Bot, YunooIssueActivity, YunooIssueActor } from "@yunoo/contracts";
import { useGT } from "gt-react";

import { useYunooIssueLabels } from "./useYunooIssueLabels";

export function useActorName(bots: ReadonlyArray<Bot>) {
  const gt = useGT();
  return (actor: YunooIssueActor | null, subject = true): string => {
    if (actor === null) return gt`nobody`;
    if (actor.type === "owner") return subject ? gt`You` : gt`Me`;
    return bots.find((bot) => bot.id === actor.botId)?.name ?? gt`a deleted bot`;
  };
}

/** One change of an issue as a sentence, and the name it starts with. */
export function useYunooIssueActivityText(bots: ReadonlyArray<Bot>) {
  const gt = useGT();
  const labels = useYunooIssueLabels();
  const nameOf = useActorName(bots);
  const sentence = ({ change, actor: author }: YunooIssueActivity): string => {
    const actor = nameOf(author);
    // Whole sentences for "You": in many languages the verb changes with it.
    const isOwner = author.type === "owner";
    switch (change.field) {
      case "status":
        return isOwner
          ? gt`You moved the issue from ${{ from: labels.status[change.from] }} to ${{ to: labels.status[change.to] }}`
          : gt`${{ actor }} moved the issue from ${{ from: labels.status[change.from] }} to ${{ to: labels.status[change.to] }}`;
      case "priority":
        return isOwner
          ? gt`You set the priority from ${{ from: labels.priority[change.from] }} to ${{ to: labels.priority[change.to] }}`
          : gt`${{ actor }} set the priority from ${{ from: labels.priority[change.from] }} to ${{ to: labels.priority[change.to] }}`;
      case "assignee":
        return isOwner
          ? gt`You changed the assignee from ${{ from: nameOf(change.from, false) }} to ${{ to: nameOf(change.to, false) }}`
          : gt`${{ actor }} changed the assignee from ${{ from: nameOf(change.from, false) }} to ${{ to: nameOf(change.to, false) }}`;
      case "pullRequestUrl":
        return change.to === null
          ? isOwner
            ? gt`You unlinked the pull request`
            : gt`${{ actor }} unlinked the pull request`
          : isOwner
            ? gt`You linked a pull request`
            : gt`${{ actor }} linked a pull request`;
      case "task":
        return change.state === "started"
          ? isOwner
            ? gt`You started working on the issue`
            : gt`${{ actor }} started working on the issue`
          : isOwner
            ? gt`You stopped working on the issue`
            : gt`${{ actor }} stopped working on the issue`;
    }
  };
  return (item: YunooIssueActivity) => ({ actor: nameOf(item.actor), text: sentence(item) });
}
