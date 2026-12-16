import type { Bot, EnvironmentId, InboxItem, InboxPreviewReadyItem } from "@yunoo/contracts";
import { T } from "gt-react";

import { EnvironmentContextChip } from "../EnvironmentContextChip";
import { Button } from "../ui/button";
import { InboxApprovalDetail } from "./InboxApprovalDetail";
import { InboxBetweenBotsDetail, InboxBetweenBotsMessages } from "./InboxBetweenBotsDetail";
import { InboxIssuePlan, InboxIssuePlanDetail } from "./InboxIssuePlanDetail";
import { InboxAge, InboxItemAvatar } from "./InboxItemParts";
import { InboxPullRequestDetail } from "./InboxPullRequestDetail";
import {
  INBOX_KIND_CLASS,
  inboxBouilleState,
  useInboxKindLabel,
  useInboxOutcomeLabel,
} from "./inboxKind";
import { InboxQuestionDetail } from "./InboxQuestionDetail";
import { cn } from "~/lib/utils";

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
  projectTitle: string | null;
  showEnvironment: boolean;
  answered: boolean;
  onSent: () => void;
  onOpenThread: () => void;
}) {
  const { item } = props;
  const kindLabel = useInboxKindLabel();
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-6">
      <header className="flex items-start gap-4">
        <InboxItemAvatar
          environmentId={props.environmentId}
          bot={props.bot}
          state={inboxBouilleState(item)}
          size={48}
          className="size-12"
        />
        <div className="min-w-0 flex-1">
          <p className={cn("text-xs font-medium", INBOX_KIND_CLASS[item.kind])}>
            {kindLabel(item.kind)}
          </p>
          <h2 className="text-lg font-semibold">{item.title}</h2>
          <p className="flex flex-wrap items-center gap-x-3 text-sm text-muted-foreground">
            {props.bot === undefined ? null : <span>{props.bot.name}</span>}
            {props.projectTitle === null ? null : <span>{props.projectTitle}</span>}
            {props.showEnvironment ? (
              <EnvironmentContextChip
                record={{ environmentId: props.environmentId, label: props.environmentId }}
              />
            ) : null}
            <InboxAge createdAt={item.createdAt} />
          </p>
        </div>
        <Button variant="outline" onClick={props.onOpenThread}>
          <T>Open thread</T>
        </Button>
      </header>
      <InboxDetailBody
        item={item}
        environmentId={props.environmentId}
        bot={props.bot}
        answered={props.answered}
        onSent={props.onSent}
      />
    </div>
  );
}
