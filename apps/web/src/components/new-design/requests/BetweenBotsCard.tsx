import type { Bot, BotMessageId, EnvironmentId, ScopedThreadRef } from "@yunoo/contracts";
import { part, plural, T, useGT, Var } from "gt-react";
import type { ReactNode } from "react";

import { BotFace } from "../../bots/BotFace";
import { AnswerInPlace, useBotWillAnswer, WillAnswer } from "./AnswerInPlace";
import { BotName, CardLine, ConversationCard } from "./ConversationCard";

/**
 * A question from one bot to another, in the task of the one that has to answer. Nothing is asked of
 * the person, and it says so for as long as that is true; they may still answer first.
 */
export function BetweenBotsCard({
  environmentId,
  threadRef,
  from,
  fromName,
  to,
  answer,
  answerable,
  askedAt,
  onToggle,
  time,
  title,
  children,
}: {
  readonly environmentId: EnvironmentId;
  /** The task of the bot that has to answer. */
  readonly threadRef: ScopedThreadRef | null;
  readonly from: Bot | null;
  readonly fromName: string;
  readonly to: Bot;
  /** Whether the answer is still to come; `unsure` when nothing tells. */
  readonly answer: "waiting" | "unsure" | "answered";
  /** The question, when the person may answer it from here. */
  readonly answerable: BotMessageId | null;
  readonly askedAt: string;
  /** Told before the person's field opens or closes. */
  readonly onToggle: () => void;
  readonly time: ReactNode;
  readonly title: ReactNode;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const replies = useBotWillAnswer(threadRef, askedAt);
  return (
    <ConversationCard
      quiet
      bot={from}
      environmentId={environmentId}
      who={
        <T>
          <Var>
            <BotName>{fromName}</BotName>
          </Var>{" "}
          asks{" "}
          <Var>
            <BotName>{to.name}</BotName>
          </Var>
        </T>
      }
      time={time}
      title={title}
      detail={<div className="flex flex-col gap-2">{children}</div>}
      aria-label={gt`${{ name: fromName }} asks ${{ other: to.name }}`}
      data-bot-mail-card=""
    >
      {/* The line stays once the answer came: a shorter card would move what is read. */}
      {answer === "waiting" && answerable !== null ? (
        <AnswerInPlace
          environmentId={environmentId}
          questionId={answerable}
          taskRef={threadRef}
          askedAt={askedAt}
          askerName={fromName}
          to={to}
          toName={to.name}
          underFace={from !== null}
          onToggle={onToggle}
        />
      ) : answer === "answered" || (answer === "waiting" && replies) ? (
        <CardLine className="py-2.25 text-nd-text-muted">
          <span className={from === null ? undefined : "mx-1.75"}>
            <BotFace environmentId={environmentId} bot={to} size={18} state="idle" />
          </span>
          <p className="min-w-0 flex-1 wrap-anywhere">
            {answer === "answered" ? (
              gt`${plural(
                { count: 1 },
                {
                  one: part`${{ names: to.name }} replied`,
                  other: part`${{ names: to.name }} replied`,
                },
              )}`
            ) : (
              <WillAnswer name={to.name} />
            )}
          </p>
        </CardLine>
      ) : null}
    </ConversationCard>
  );
}
