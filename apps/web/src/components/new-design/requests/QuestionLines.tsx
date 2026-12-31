import type { ClosedBy, ConversationAsk } from "@yunoo/client-runtime/state/conversationAsks";
import { optionTitle, userInputQuestionParts } from "@yunoo/client-runtime/state/inbox";
import { getQuestionAnswerText } from "@yunoo/client-runtime/work-log/user-input";
import type { Bot, EnvironmentId } from "@yunoo/contracts";
import { markdownExcerpt } from "@yunoo/shared/markdownExcerpt";
import { T, useGT, Var } from "gt-react";
import { ChevronDownIcon } from "~/icons";
import { type ReactNode, type Ref, useId } from "react";

import { cn } from "~/lib/utils";
import { BotFace } from "../../bots/BotFace";
import ChatMarkdown from "../../ChatMarkdown";
import { AnswerAttachments } from "../../chat/TimelineQuestionExchange";
import type { TimelineRowSharedState } from "../../chat/timelineRowContext";
import { Collapsible, CollapsiblePanel } from "../../ui/collapsible";
import { InlineButton } from "../../ui/button";
import { BotName } from "./ConversationCard";

interface Asker {
  readonly bot: Bot | null;
  readonly name: string | null;
  readonly environmentId: EnvironmentId;
}

const Face = ({ bot, environmentId, waits }: Asker & { readonly waits: boolean }) =>
  bot === null ? null : (
    <BotFace environmentId={environmentId} bot={bot} size={18} state={waits ? "waiting" : "idle"} />
  );

const LINE_CLASS =
  "flex w-full min-w-0 cursor-pointer items-center gap-2 text-start text-nd-body text-nd-text-muted outline-none hover:text-nd-text focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";

/** A question that waits while another one is open. A click opens it in turn. */
export function FoldedAsk({
  asker,
  approval,
  title,
  onOpen,
}: {
  readonly asker: Asker;
  readonly approval: boolean;
  /** Written by the bot. */
  readonly title: string;
  readonly onOpen: () => void;
}) {
  const { name } = asker;
  const said = <bdi>{title}</bdi>;
  return (
    <button
      type="button"
      aria-expanded={false}
      onClick={onOpen}
      className={cn(LINE_CLASS, "min-h-10 rounded-nd-panel border border-nd-line px-3.5")}
    >
      <Face {...asker} waits />
      <span className="min-w-0 flex-1 truncate">
        {name === null ? (
          <T>
            The agent is also waiting for your answer: <Var>{said}</Var>
          </T>
        ) : approval ? (
          <T>
            <Var>
              <BotName>{name}</BotName>
            </Var>{" "}
            is also asking for an approval: <Var>{said}</Var>
          </T>
        ) : (
          <T>
            <Var>
              <BotName>{name}</BotName>
            </Var>{" "}
            is also waiting for your answer: <Var>{said}</Var>
          </T>
        )}
      </span>
      <ChevronDownIcon aria-hidden className="size-3.5 shrink-0" />
    </button>
  );
}

type Answered = Extract<ConversationAsk, { kind: "answered" }>;

/** What was answered, on one line for all its questions; empty when only files were sent. */
export function useAnswerSummary(ask: Answered | null): string {
  const gt = useGT();
  if (ask === null) return "";
  const texts = ask.questions
    .map((question) => {
      const given = ask.answers?.[question.id];
      return Array.isArray(given) && given.length === 0
        ? gt`None selected`
        : optionTitle(getQuestionAnswerText(given, question));
    })
    .filter((text) => text !== "");
  const files = Object.values(ask.attachments ?? {})
    .flat()
    .map(({ name }) => name);
  return (texts.length > 0 ? texts.join(" · ") : files.join(", ")).replace(/\s+/g, " ").trim();
}

function WhoAnswered({ by, name }: { readonly by: AnsweredBy; readonly name: string | null }) {
  const gt = useGT();
  const whom = name === null ? null : <BotName>{name}</BotName>;
  switch (by) {
    case "dismissed":
      return whom === null ? (
        gt`This question is no longer waiting for an answer.`
      ) : (
        <T>
          <Var>{whom}</Var>'s question was dismissed
        </T>
      );
    case "nobody":
      return whom === null ? (
        gt`This question is no longer waiting for an answer.`
      ) : (
        <T>
          <Var>{whom}</Var> no longer waits for your answer
        </T>
      );
    case "agent":
      return whom === null ? (
        <T>An agent answered</T>
      ) : (
        <T>
          An agent answered <Var>{whom}</Var>
        </T>
      );
    case "elsewhere":
      return whom === null ? (
        <T>Already answered</T>
      ) : (
        <T>
          Already answered <Var>{whom}</Var>
        </T>
      );
    case "person":
      return whom === null ? (
        <T>You answered</T>
      ) : (
        <T>
          You answered <Var>{whom}</Var>
        </T>
      );
  }
}

/** `elsewhere`: the question was open here and another device, or a message sent twice, closed it. */
export type AnsweredBy = ClosedBy | "elsewhere";

/** An answered question: one line that keeps the answer, and opens to what was asked. */
export function AnsweredAsk({
  ref,
  asker,
  ask,
  by,
  summary,
  time,
  view,
  open,
  onToggle,
  onOpenTask,
}: {
  readonly ref?: Ref<HTMLButtonElement> | undefined;
  readonly asker: Asker;
  readonly ask: Answered;
  readonly by: AnsweredBy;
  readonly summary: string;
  readonly time: ReactNode;
  readonly view: Pick<TimelineRowSharedState, "threadRef" | "markdownCwd">;
  readonly open: boolean;
  readonly onToggle: () => void;
  /** Leads to the task that asked, when it is not this conversation. */
  readonly onOpenTask: (() => void) | undefined;
}) {
  const gt = useGT();
  const contentId = useId();
  const { name } = asker;
  const parts = userInputQuestionParts(ask.questions);
  const markdown = (text: string, className: string) => (
    <ChatMarkdown
      text={text}
      cwd={view.markdownCwd}
      threadRef={view.threadRef ?? undefined}
      lineBreaks
      className={className}
    />
  );
  return (
    <Collapsible open={open}>
      <button
        ref={ref}
        type="button"
        aria-expanded={open}
        aria-controls={contentId}
        data-scroll-anchor-ignore
        onClick={onToggle}
        className={cn(LINE_CLASS, "min-h-7 rounded-nd-control px-0.5")}
      >
        <Face {...asker} waits={false} />
        <span className="min-w-0 truncate">
          {summary === "" ? (
            <WhoAnswered by={by} name={name} />
          ) : (
            <T>
              <Var>
                <WhoAnswered by={by} name={name} />
              </Var>
              : <Var>{<bdi className="font-medium text-nd-text">{summary}</bdi>}</Var>
            </T>
          )}
        </span>
        <span className="shrink-0 text-xs tabular-nums">{time}</span>
        <ChevronDownIcon
          aria-hidden
          className={cn(
            "size-3.5 shrink-0 transition-transform duration-200 motion-reduce:transition-none",
            open && "rotate-180",
          )}
        />
      </button>
      <CollapsiblePanel id={contentId}>
        <div
          className={cn(
            "flex flex-col gap-3 pt-1.5 pb-2 pe-1 text-nd-body wrap-anywhere",
            asker.bot === null ? "ps-0.5" : "ps-7",
          )}
          data-question-exchange=""
        >
          <p className="text-nd-text-muted">
            {name === null ? (
              <T>The agent asked</T>
            ) : (
              <T>
                <Var>
                  <BotName>{name}</BotName>
                </Var>{" "}
                asked
              </T>
            )}
          </p>
          {parts.questions.map((part, index) => {
            const question = ask.questions[index];
            const text = question
              ? optionTitle(getQuestionAnswerText(ask.answers?.[part.id], question))
              : "";
            const context = [index === 0 ? parts.context : null, part.context]
              .filter((value) => value !== null && value !== "")
              .join("\n\n");
            // Only a row of the conversation has files, and what they need to open.
            const files = ask.attachments?.[part.id];
            return (
              <div key={part.id} className="flex flex-col gap-1.5">
                <div data-thread-find-text="true">
                  {markdown(part.title, "text-sm text-nd-text")}
                  {context === "" ? null : markdown(context, "text-sm text-nd-text-muted")}
                </div>
                {text === "" ? null : (
                  <p
                    dir="auto"
                    className="border-s-2 border-nd-line-selected ps-2.5 text-sm text-nd-text whitespace-pre-wrap select-text"
                    data-thread-find-text="true"
                  >
                    {text}
                  </p>
                )}
                {files === undefined || files.length === 0 ? null : (
                  <AnswerAttachments attachments={files} />
                )}
              </div>
            );
          })}
          {onOpenTask === undefined || name === null ? null : (
            <InlineButton tone="muted" className="self-start" onClick={onOpenTask}>
              {gt`Open ${{ name }}'s task`}
            </InlineButton>
          )}
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
}

/** The words of an open question for a line of text. */
export const askTitle = (ask: Extract<ConversationAsk, { kind: "question" }>) => {
  const [first] = userInputQuestionParts(ask.question.questions).questions;
  return first === undefined ? "" : markdownExcerpt(first.title);
};
