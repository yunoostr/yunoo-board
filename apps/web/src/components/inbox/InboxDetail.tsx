import type { Bot, BotId, EnvironmentId, InboxItem, InboxPreviewReadyItem } from "@yunoo/contracts";
import { markdownExcerpt } from "@yunoo/shared/markdownExcerpt";
import { T } from "gt-react";

import { EnvironmentContextChip } from "../EnvironmentContextChip";
import ChatMarkdown from "../ChatMarkdown";
import { findEnvironmentBot } from "../bots/botAddress.logic";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { InboxApprovalDetail } from "./InboxApprovalDetail";
import { InboxBetweenBotsDetail } from "./InboxBetweenBotsDetail";
import { InboxIssuePlanDetail } from "./InboxIssuePlanDetail";
import { InboxDoneDetail } from "./InboxDoneDetail";
import {
  useInboxAskText,
  useInboxDecisionText,
  useInboxReadyContext,
  useInboxReplyPlaceholder,
} from "./inboxAsk";
import { InboxItemAvatar } from "./InboxItemParts";
import { InboxPullRequestDetail } from "./InboxPullRequestDetail";
import { inboxBouilleState } from "./inboxKind";
import { InboxQuestionDetail } from "./InboxQuestionDetail";
import { useEnvironmentBots } from "~/state/bots";

function InboxTaskDoneBody(props: {
  readonly result: string;
  readonly environmentId: EnvironmentId;
}) {
  const { result } = props;
  return (
    <div className="rounded-xl border bg-card px-4 py-3 text-sm">
      {result === "" ? (
        <p className="text-muted-foreground">
          <T>The bot finished without a message.</T>
        </p>
      ) : (
        <ChatMarkdown
          text={result}
          cwd={undefined}
          environmentId={props.environmentId}
          parseRawHtml={false}
        />
      )}
    </div>
  );
}

function InboxPreviewReadyBody(props: {
  readonly item: InboxPreviewReadyItem;
  readonly environmentId: EnvironmentId;
}) {
  const { item } = props;
  return (
    <div className="rounded-xl border bg-card px-4 py-3 text-sm">
      {item.summary === "" ? null : (
        <ChatMarkdown
          text={item.summary}
          cwd={undefined}
          environmentId={props.environmentId}
          parseRawHtml={false}
        />
      )}
      <a
        href={item.url}
        target="_blank"
        rel="noreferrer"
        className="break-all text-info-foreground underline-offset-2 hover:underline"
      >
        {item.url}
      </a>
    </div>
  );
}

function InboxDetailBody(props: {
  item: InboxItem;
  environmentId: EnvironmentId;
  bot: Bot | undefined;
  answered: boolean;
  primaryLabel: string | null;
  replyPlaceholder: string;
  onSent: () => void;
}) {
  const { item } = props;
  if (item.doneAt !== null) {
    return <InboxDoneDetail item={item} environmentId={props.environmentId} />;
  }
  // Decided elsewhere while on screen: none of its buttons, which would act on what is gone.
  // A question and an approval say so themselves.
  if (props.answered && item.kind !== "question" && item.kind !== "approval") {
    return (
      <p className="text-sm text-muted-foreground">
        <T>This was decided elsewhere. Open the thread to see what happened.</T>
      </p>
    );
  }
  switch (item.kind) {
    case "question":
      return (
        <InboxQuestionDetail
          item={item}
          environmentId={props.environmentId}
          answered={props.answered}
          primaryLabel={props.primaryLabel}
          replyPlaceholder={props.replyPlaceholder}
          onSent={props.onSent}
        />
      );
    case "task-done":
      return <InboxTaskDoneBody result={item.result} environmentId={props.environmentId} />;
    case "preview-ready":
      return <InboxPreviewReadyBody item={item} environmentId={props.environmentId} />;
    case "pr-ready":
      return (
        <InboxPullRequestDetail
          item={item}
          environmentId={props.environmentId}
          bot={props.bot}
          primaryLabel={props.primaryLabel}
        />
      );
    case "approval":
      return (
        <InboxApprovalDetail
          item={item}
          environmentId={props.environmentId}
          answered={props.answered}
          primaryLabel={props.primaryLabel}
          onSent={props.onSent}
        />
      );
    case "issue-plan":
      return (
        <InboxIssuePlanDetail
          item={item}
          environmentId={props.environmentId}
          primaryLabel={props.primaryLabel}
          replyPlaceholder={props.replyPlaceholder}
          onSent={props.onSent}
        />
      );
    case "between-bots":
      return (
        <InboxBetweenBotsDetail
          item={item}
          environmentId={props.environmentId}
          primaryLabel={props.primaryLabel}
          replyPlaceholder={props.replyPlaceholder}
          onSent={props.onSent}
        />
      );
  }
}

export function InboxDetail(props: {
  item: InboxItem;
  environmentId: EnvironmentId;
  bot: Bot | undefined;
  showEnvironment: boolean;
  answered: boolean;
  onSent: () => void;
  onOpenThread: () => void;
}) {
  const { item } = props;
  const { entries: botEntries } = useEnvironmentBots();
  const botById = (id: BotId) => findEnvironmentBot(botEntries, props.environmentId, id)?.bot;
  const botName = (id: BotId | null) => (id === null ? null : (botById(id)?.name ?? null));
  const ask = useInboxAskText(item, botName);
  const decision = useInboxDecisionText(item, botName);
  const replyPlaceholder = useInboxReplyPlaceholder(item, botName);
  const readyContext = useInboxReadyContext(
    item.kind === "pr-ready" ? item.pullRequest.number : 0,
    item.kind === "pr-ready" ? item.pullRequest.mergeFailure : undefined,
  );
  const context =
    item.kind === "pr-ready" && item.ask?.type === "merge"
      ? `${readyContext} [${item.pullRequest.repository}#${item.pullRequest.number}](${item.pullRequest.url})`
      : item.summary;
  // An item without an ask keeps its title as the heading and its summary as the context.
  const heading =
    decision !== null ? `${decision}.` : item.ask === undefined ? item.title : ask.question;
  // An open question titles and frames itself: its questions are the headings, its context sits above.
  const asksQuestions = item.kind === "question" && item.doneAt === null && !props.answered;
  // A report's summary is its first line, cut by the server: the report below shows it whole.
  const showContext =
    !asksQuestions &&
    // Its card shows all of it.
    !(item.kind === "approval" && item.appCall !== undefined) &&
    item.doneAt === null &&
    !(item.kind === "task-done" && item.result.trim() !== "") &&
    context.trim() !== "" &&
    context.trim() !== heading.trim();
  const bots =
    item.ask?.type === "let-continue"
      ? [botById(item.ask.fromBotId), botById(item.ask.toBotId)]
      : [props.bot];
  const ticketLine = item.ticket
    ? item.ticket.label === null
      ? item.ticket.title
      : `${item.ticket.label} · ${item.ticket.title}`
    : item.title;
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-6 scrollbar-gutter-both">
      <div className="mx-auto flex w-full max-w-(--chat-content-max-width) flex-col gap-5">
        <header className="flex flex-col gap-3">
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  onClick={props.onOpenThread}
                  className="flex min-w-0 items-center gap-2 self-start text-sm text-muted-foreground hover:text-foreground"
                />
              }
            >
              <span className="flex shrink-0 -space-x-1.5">
                {bots.map((bot, index) => (
                  <InboxItemAvatar
                    key={bot?.id ?? index}
                    environmentId={props.environmentId}
                    bot={bot}
                    state={inboxBouilleState(item)}
                    size={20}
                    className="size-5"
                  />
                ))}
              </span>
              <span className="truncate">{ticketLine}</span>
              {props.showEnvironment ? (
                <EnvironmentContextChip
                  record={{ environmentId: props.environmentId, label: props.environmentId }}
                />
              ) : null}
            </TooltipTrigger>
            <TooltipPopup side="top">
              <T>Open thread</T>
            </TooltipPopup>
          </Tooltip>
          {asksQuestions ? null : (
            <h2 className="text-lg font-semibold">{markdownExcerpt(heading)}</h2>
          )}
          {showContext ? (
            <ChatMarkdown
              text={context}
              cwd={undefined}
              environmentId={props.environmentId}
              parseRawHtml={false}
            />
          ) : null}
        </header>
        <InboxDetailBody
          item={item}
          environmentId={props.environmentId}
          bot={props.bot}
          answered={props.answered}
          primaryLabel={ask.primaryLabel}
          replyPlaceholder={replyPlaceholder}
          onSent={props.onSent}
        />
      </div>
    </div>
  );
}
