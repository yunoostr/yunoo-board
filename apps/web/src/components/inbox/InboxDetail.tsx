import type { Bot, BotId, EnvironmentId, InboxItem, InboxPreviewReadyItem } from "@yunoo/contracts";
import { T } from "gt-react";

import { EnvironmentContextChip } from "../EnvironmentContextChip";
import ChatMarkdown from "../ChatMarkdown";
import { findEnvironmentBot } from "../bots/botAddress.logic";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { InboxApprovalDetail } from "./InboxApprovalDetail";
import { InboxBetweenBotsDetail, InboxBetweenBotsMessages } from "./InboxBetweenBotsDetail";
import { InboxIssuePlan, InboxIssuePlanDetail } from "./InboxIssuePlanDetail";
import { useInboxAskText, useInboxReadyContext } from "./inboxAsk";
import { InboxItemAvatar } from "./InboxItemParts";
import { InboxPullRequestDetail } from "./InboxPullRequestDetail";
import { inboxBouilleState, useInboxOutcomeLabel } from "./inboxKind";
import { InboxQuestionDetail } from "./InboxQuestionDetail";
import { useEnvironmentBots } from "~/state/bots";

function InboxTaskDoneBody({ result }: { readonly result: string }) {
  return (
    <div className="rounded-xl border bg-card px-4 py-3 text-sm">
      {result === "" ? (
        <p className="text-muted-foreground">
          <T>The bot finished without a message.</T>
        </p>
      ) : (
        <p className="whitespace-pre-wrap break-words">{result}</p>
      )}
    </div>
  );
}

function InboxPreviewReadyBody({ item }: { readonly item: InboxPreviewReadyItem }) {
  return (
    <div className="rounded-xl border bg-card px-4 py-3 text-sm">
      {item.summary === "" ? null : <p>{item.summary}</p>}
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

/** What was decided, read only: the actions of a decision are gone once it is taken. */
function InboxDecidedBody(props: {
  readonly item: InboxItem;
  readonly environmentId: EnvironmentId;
}) {
  const { item } = props;
  const outcomeLabel = useInboxOutcomeLabel();
  if (item.kind === "between-bots") {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-sm font-medium">
          {item.outcome === undefined ? <T>Done</T> : outcomeLabel(item.outcome)}
        </p>
        <InboxBetweenBotsMessages item={item} environmentId={props.environmentId} />
      </div>
    );
  }
  if (item.kind === "issue-plan") {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-sm font-medium">
          {item.outcome === undefined ? <T>Done</T> : outcomeLabel(item.outcome)}
        </p>
        <InboxIssuePlan item={item} />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2 rounded-xl border bg-card px-4 py-3 text-sm">
      <p className="font-medium">
        {item.outcome === undefined ? <T>Done</T> : outcomeLabel(item.outcome)}
      </p>
      {item.kind === "question"
        ? item.questions.map((question) => <p key={question.id}>{question.question}</p>)
        : null}
      {item.kind === "approval" && item.command !== null ? (
        <pre className="overflow-x-auto rounded-md bg-muted px-3 py-2 font-mono text-xs">
          {item.command}
        </pre>
      ) : null}
      {item.kind === "pr-ready" ? (
        <a
          href={item.pullRequest.url}
          target="_blank"
          rel="noreferrer"
          className="text-info-foreground underline-offset-2 hover:underline"
        >
          {item.pullRequest.repository}#{item.pullRequest.number} {item.pullRequest.title}
        </a>
      ) : null}
      {item.summary === "" || item.kind !== "approval" ? null : (
        <p className="text-muted-foreground">{item.summary}</p>
      )}
    </div>
  );
}

function InboxDetailBody(props: {
  item: InboxItem;
  environmentId: EnvironmentId;
  bot: Bot | undefined;
  answered: boolean;
  onSent: () => void;
}) {
  const { item } = props;
  if (item.doneAt !== null) {
    return <InboxDecidedBody item={item} environmentId={props.environmentId} />;
  }
  switch (item.kind) {
    case "question":
      return (
        <InboxQuestionDetail
          item={item}
          environmentId={props.environmentId}
          answered={props.answered}
          onSent={props.onSent}
        />
      );
    case "task-done":
      return <InboxTaskDoneBody result={item.result} />;
    case "preview-ready":
      return <InboxPreviewReadyBody item={item} />;
    case "pr-ready":
      return (
        <InboxPullRequestDetail item={item} environmentId={props.environmentId} bot={props.bot} />
      );
    case "approval":
      return (
        <InboxApprovalDetail
          item={item}
          environmentId={props.environmentId}
          answered={props.answered}
          onSent={props.onSent}
        />
      );
    case "issue-plan":
      return (
        <InboxIssuePlanDetail
          item={item}
          environmentId={props.environmentId}
          onSent={props.onSent}
        />
      );
    case "between-bots":
      return (
        <InboxBetweenBotsDetail
          item={item}
          environmentId={props.environmentId}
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
  const ask = useInboxAskText(item, (id) => (id === null ? null : (botById(id)?.name ?? null)));
  const readyContext = useInboxReadyContext(item.kind === "pr-ready" ? item.pullRequest.number : 0);
  const context =
    item.kind === "pr-ready" && item.ask?.type === "merge"
      ? `${readyContext} [${item.pullRequest.repository}#${item.pullRequest.number}](${item.pullRequest.url})`
      : item.summary;
  // An item without an ask keeps its title as the heading and its summary as the context.
  const heading = item.ask === undefined ? item.title : ask.question;
  const showContext = context.trim() !== "" && context.trim() !== heading.trim();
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
          <h2 className="text-lg font-semibold">{heading}</h2>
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
          onSent={props.onSent}
        />
      </div>
    </div>
  );
}
