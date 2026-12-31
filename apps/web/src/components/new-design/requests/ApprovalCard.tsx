import type { Bot, EnvironmentId, InboxApprovalItem } from "@yunoo/contracts";
import { T, useGT, Var } from "gt-react";
import type { ReactNode } from "react";

import { Button } from "../../ui/button";
import { useApprovalWords } from "./approvalWords";
import { BotName, CardLine, ConversationCard } from "./ConversationCard";

/**
 * A bot this conversation waits for asks for an approval. It is never given from here: its task
 * shows all that would be done.
 */
export function ApprovalCard({
  item,
  environmentId,
  bot,
  name,
  time,
  onOpenTask,
}: {
  readonly item: InboxApprovalItem;
  readonly environmentId: EnvironmentId;
  readonly bot: Bot | null;
  readonly name: string;
  readonly time: ReactNode;
  readonly onOpenTask: () => void;
}) {
  const gt = useGT();
  const words = useApprovalWords(item.requestKind, name);
  return (
    <ConversationCard
      bot={bot}
      environmentId={environmentId}
      who={
        <T>
          <Var>
            <BotName>{name}</BotName>
          </Var>{" "}
          asks for an approval
        </T>
      }
      time={time}
      title={item.reason ?? words.title}
      detail={
        item.detailPending === true ? (
          <T>The text of this request has not arrived yet.</T>
        ) : item.command === null ? null : (
          <code className="block max-h-44 overflow-y-auto font-mono text-xs leading-5 whitespace-pre-wrap">
            {item.command}
          </code>
        )
      }
      aria-label={gt`${{ name }} asks for an approval`}
      tabIndex={-1}
      data-question-card={item.requestId}
    >
      <CardLine className="flex-wrap ps-3.5">
        <p
          className={`min-w-48 flex-1 text-nd-text-muted ${bot === null ? "" : "ps-11 @max-[470px]:ps-0"}`}
        >
          <T>It is given in the task, where you see all that will be done.</T>
        </p>
        <Button size="sm" variant="outline" className="h-7.5 sm:h-7.5" onClick={onOpenTask}>
          {gt`Open ${{ name }}'s task`}
        </Button>
      </CardLine>
    </ConversationCard>
  );
}
