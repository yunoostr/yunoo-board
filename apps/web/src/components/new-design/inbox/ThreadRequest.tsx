import { inboxReportHeading } from "@yunoo/client-runtime/state/inbox";
import type { Bot, BotId, EnvironmentId, InboxItem } from "@yunoo/contracts";
import { T } from "gt-react";
import { ChevronRightIcon } from "lucide-react";
import type { ReactNode, Ref } from "react";

import { useEnvironmentBots } from "~/state/bots";
import { findEnvironmentBot } from "../../bots/botAddress.logic";
import { InboxBotExchange } from "../../inbox/InboxBotExchange";
import { InboxDoneDetail } from "../../inbox/InboxDoneDetail";
import { InboxItemAvatar } from "../../inbox/InboxItemParts";
import {
  useInboxAskText,
  useInboxDecisionText,
  useInboxReadyContext,
  useInboxReplyPlaceholder,
} from "../../inbox/inboxAsk";
import type { AnswerFieldHandle } from "../requests/AnswerField";
import {
  RequestButton,
  RequestFooter,
  RequestFooterSpace,
  RequestLetter,
  RequestCard,
  RequestOutcome,
} from "../requests/RequestCard";
import { ApprovalRequest } from "./ApprovalRequest";
import { BetweenBotsAnswers } from "./BetweenBotsRequest";
import { PlanAnswers, PlanCard } from "./PlanRequest";
import { PullRequestRequest } from "./PullRequestRequest";
import { QuestionRequest } from "./QuestionRequest";
import {
  plainTitle,
  REQUEST_FROM_LINK_CLASS,
  RequestContext,
  RequestFrom,
  RequestPage,
  RequestTitle,
} from "./RequestPage";
import ChatMarkdown from "../../ChatMarkdown";

const REFUSED = new Set<InboxItem["outcome"]>(["denied", "stopped", "changes-requested"]);

/** A request of a thread: its question, its approval, its plan... or what was decided of it. */
export function ThreadRequest(props: {
  readonly item: InboxItem;
  readonly environmentId: EnvironmentId;
  readonly bot: Bot | undefined;
  readonly showEnvironment: boolean;
  /** Answered somewhere else while on screen. */
  readonly answered: boolean;
  readonly fieldRef: Ref<AnswerFieldHandle>;
  readonly onSent: () => void;
  readonly onOpenThread: () => void;
}) {
  const { item, environmentId, answered, fieldRef, onSent } = props;
  const { entries } = useEnvironmentBots();
  const botById = (id: BotId) => findEnvironmentBot(entries, environmentId, id)?.bot;
  const nameOf = (id: BotId | null) => (id === null ? null : (botById(id)?.name ?? null));
  const ask = useInboxAskText(item, nameOf);
  const decision = useInboxDecisionText(item, nameOf);
  const replyPlaceholder = useInboxReplyPlaceholder(item, nameOf);
  const readyContext = useInboxReadyContext(
    item.kind === "pr-ready" ? item.pullRequest.number : 0,
    item.kind === "pr-ready" ? item.pullRequest.mergeFailure : undefined,
  );
  const isDone = item.doneAt !== null;
  const decided = isDone ? (decision ?? "") : null;
  const botName = props.bot?.name ?? null;
  const pair = item.ask?.type === "let-continue" ? [item.ask.fromBotId, item.ask.toBotId] : null;
  const bots = pair === null ? [props.bot] : pair.map(botById);
  const pairNames = pair?.map((id) => nameOf(id) ?? id).join(", ");
  const ticket =
    item.ticket === undefined
      ? item.title
      : item.ticket.label === null
        ? item.ticket.title
        : `${item.ticket.label} · ${item.ticket.title}`;
  const canAccept = ask.primaryLabel !== null;

  const heading = inboxReportHeading(item, item.ask === undefined ? item.title : ask.question);
  const summary =
    item.kind === "pr-ready" && item.ask?.type === "merge"
      ? `${readyContext} [${item.pullRequest.repository}#${item.pullRequest.number}](${item.pullRequest.url})`
      : item.summary;
  const context = summary.trim() === heading.trim() ? "" : summary;

  /** What became of it, in place of its answers; null while it waits. */
  const ending = (elsewhere: ReactNode): ReactNode =>
    isDone ? (
      decided === "" ? null : (
        <RequestOutcome refused={REFUSED.has(item.outcome)}>{decided}</RequestOutcome>
      )
    ) : answered ? (
      <RequestOutcome>{elsewhere}</RequestOutcome>
    ) : null;
  const decidedElsewhere = <T>This was decided elsewhere. Open the thread to see what happened.</T>;

  const body = () => {
    switch (item.kind) {
      case "question":
        return isDone || answered ? (
          <>
            <RequestTitle>{plainTitle(ask.question)}</RequestTitle>
            {ending(<T>No longer waiting</T>)}
          </>
        ) : (
          <QuestionRequest
            item={item}
            environmentId={environmentId}
            botName={botName}
            fieldRef={fieldRef}
            onSent={onSent}
          />
        );
      case "approval":
        return (
          <ApprovalRequest
            item={item}
            environmentId={environmentId}
            botName={botName}
            canAccept={canAccept}
            answered={answered}
            decided={decided}
            onSent={onSent}
          />
        );
      case "issue-plan":
        return (
          <>
            <RequestTitle>{plainTitle(heading)}</RequestTitle>
            <RequestContext text={context} environmentId={environmentId} />
            <PlanCard item={item} environmentId={environmentId} botName={botName} />
            {ending(decidedElsewhere) ?? (
              <PlanAnswers
                item={item}
                environmentId={environmentId}
                canAccept={canAccept}
                fieldRef={fieldRef}
                onSent={onSent}
              />
            )}
          </>
        );
      case "between-bots":
        return (
          <>
            <RequestTitle>{plainTitle(heading)}</RequestTitle>
            <RequestContext text={context} environmentId={environmentId} />
            <div className="mt-4">
              <InboxBotExchange item={item} environmentId={environmentId} />
            </div>
            {ending(decidedElsewhere) ?? (
              <BetweenBotsAnswers
                item={item}
                environmentId={environmentId}
                primaryLabel={ask.primaryLabel}
                replyPlaceholder={replyPlaceholder}
                fieldRef={fieldRef}
                onSent={onSent}
              />
            )}
          </>
        );
      case "pr-ready":
        return (
          <>
            <RequestTitle>{plainTitle(heading)}</RequestTitle>
            {isDone ? null : <RequestContext text={context} environmentId={environmentId} />}
            <PullRequestRequest
              item={item}
              environmentId={environmentId}
              botName={botName}
              canAccept={canAccept}
              ending={ending(decidedElsewhere)}
            />
          </>
        );
      case "task-done":
        return (
          <>
            <RequestTitle>{plainTitle(heading)}</RequestTitle>
            <RequestCard className="mt-4">
              <RequestLetter>
                {item.result === "" ? (
                  <T>The bot finished without a message.</T>
                ) : (
                  <ChatMarkdown
                    text={item.result}
                    cwd={undefined}
                    environmentId={environmentId}
                    parseRawHtml={false}
                  />
                )}
              </RequestLetter>
            </RequestCard>
          </>
        );
      case "preview-ready":
        return (
          <>
            <RequestTitle>{plainTitle(heading)}</RequestTitle>
            <RequestContext text={context} environmentId={environmentId} />
            <a
              href={item.url}
              target="_blank"
              rel="noreferrer"
              className="mt-3 inline-block break-all underline underline-offset-2"
            >
              {item.url}
            </a>
          </>
        );
    }
  };
  // An ask this version does not know: its answers live in the thread, where the app is up to date.
  const isUnknown = !isDone && !answered && item.ask === undefined && item.kind !== "question";
  return (
    <RequestPage>
      <RequestFrom
        picture={bots.map((bot, index) => (
          <InboxItemAvatar
            key={bot?.id ?? index}
            environmentId={environmentId}
            bot={bot}
            state={isDone || answered ? "idle" : "waiting"}
            size={36}
            className="size-9"
          />
        ))}
        name={pairNames ?? botName ?? <T>A thread without a bot</T>}
        environmentId={props.showEnvironment ? environmentId : null}
      >
        <button type="button" onClick={props.onOpenThread} className={REQUEST_FROM_LINK_CLASS}>
          <span className="sr-only">
            <T>Open thread</T>
          </span>
          <span className="truncate">{ticket}</span>
          <ChevronRightIcon aria-hidden />
        </button>
      </RequestFrom>
      {body()}
      {isUnknown ? (
        <RequestFooter>
          <span className="min-w-0 text-nd-text-muted">
            <T>This request may need more than what is shown here.</T>
          </span>
          <RequestFooterSpace />
          <RequestButton onClick={props.onOpenThread}>
            <T>Open thread</T>
          </RequestButton>
        </RequestFooter>
      ) : null}
      {isDone ? (
        <div className="mt-4 border-t border-nd-line pt-4">
          <InboxDoneDetail item={item} environmentId={environmentId} />
        </div>
      ) : null}
    </RequestPage>
  );
}
