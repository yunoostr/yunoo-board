import type { ScopedThreadRef } from "@yunoo/contracts";
import { T, useGT } from "gt-react";

import { useBotsOf } from "~/state/bots";
import { useThreadShell } from "~/state/entities";
import { ASK_FOOTER_CLASS, AskCard } from "./AskCard";
import { AnswerButton, RequestButton, RequestFooter, RequestFooterSpace } from "./RequestCard";

/** A plan that waits for a word, which stands whole in the conversation above. */
export function ThreadPlan({
  threadRef,
  disabled,
  blocked,
  onAccept,
  onCorrect,
}: {
  readonly threadRef: ScopedThreadRef;
  readonly disabled: boolean;
  /** Something is written in the message field: it would leave with the acceptance. */
  readonly blocked: boolean;
  readonly onAccept: () => void;
  readonly onCorrect: () => void;
}) {
  const gt = useGT();
  const botId = useThreadShell(threadRef)?.source.botId ?? null;
  const { bots } = useBotsOf(botId === null ? null : threadRef.environmentId);
  const bot = bots.find((candidate) => candidate.id === botId) ?? null;
  const title = gt`Does this plan suit you?`;
  return (
    <AskCard
      label={title}
      bot={bot}
      environmentId={threadRef.environmentId}
      title={title}
      note={
        bot === null
          ? gt`The agent starts once you accept.`
          : gt`${{ name: bot.name }} starts once you accept.`
      }
      footer={
        <RequestFooter className={ASK_FOOTER_CLASS}>
          <span className="min-w-0 flex-1 text-nd-text-faint">
            {blocked ? (
              <T>Send or clear your message to accept the plan.</T>
            ) : (
              <T>The plan is above, in the conversation.</T>
            )}
          </span>
          <RequestFooterSpace />
          <RequestButton disabled={disabled} onClick={onCorrect}>
            <T context="verb, asks for changes to a plan">Correct</T>
          </RequestButton>
          <AnswerButton variant="default" disabled={disabled || blocked} onAnswer={onAccept}>
            <T>Accept the plan</T>
          </AnswerButton>
        </RequestFooter>
      }
    />
  );
}
