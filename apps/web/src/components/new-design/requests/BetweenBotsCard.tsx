import { botTaskState } from "@yunoo/client-runtime/state/botRequests";
import type { Bot, EnvironmentId, ScopedThreadRef } from "@yunoo/contracts";
import { part, plural, T, useGT, Var } from "gt-react";
import type { ReactNode } from "react";

import { useNowMinute } from "~/hooks/useNowMinute";
import { useThreadShell } from "~/state/entities";
import { BotFace } from "../../bots/BotFace";
import { BotName, CardLine, ConversationCard } from "./ConversationCard";

/**
 * A question from one bot to another, in the task of the one that has to answer. Nothing is asked of
 * the person, and it says so for as long as that is true.
 */
export function BetweenBotsCard({
  environmentId,
  threadRef,
  from,
  fromName,
  to,
  answer,
  askedAt,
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
  readonly askedAt: string;
  readonly time: ReactNode;
  readonly title: ReactNode;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const now = Date.parse(useNowMinute());
  const shell = useThreadShell(threadRef);
  const task = shell === null ? null : botTaskState({ createdAt: askedAt }, shell, true, now).kind;
  // The reply arrives a moment after the turn that wrote it.
  const replies =
    task === "working" ||
    task === "queued" ||
    (task === "ending" && shell?.latestRun?.status === "completed");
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
      {answer === "answered" || (answer === "waiting" && replies) ? (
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
              <T>
                <Var>
                  <bdi>{to.name}</bdi>
                </Var>{" "}
                will answer. There is nothing for you to do.
              </T>
            )}
          </p>
        </CardLine>
      ) : null}
    </ConversationCard>
  );
}
