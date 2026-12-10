import type { Bot, EnvironmentId, InboxItem } from "@yunoo/contracts";
import { T } from "gt-react";

import { Button } from "../ui/button";
import { InboxApprovalDetail } from "./InboxApprovalDetail";
import { InboxAge, InboxItemAvatar } from "./InboxItemParts";
import { InboxPullRequestDetail } from "./InboxPullRequestDetail";
import { INBOX_KIND_CLASS, useInboxKindLabel } from "./inboxKind";
import { InboxQuestionDetail } from "./InboxQuestionDetail";
import { cn } from "~/lib/utils";

function InboxDetailPlaceholder({ item }: { readonly item: InboxItem }) {
  return (
    <div className="rounded-xl border bg-card px-4 py-3 text-sm">
      {item.summary === "" ? null : <p>{item.summary}</p>}
      <p className="text-muted-foreground">
        <T>The details of this decision are coming soon.</T>
      </p>
    </div>
  );
}

/** One case per kind: the tickets that build a kind's detail replace its placeholder. */
function InboxDetailBody(props: {
  item: InboxItem;
  environmentId: EnvironmentId | null;
  bot: Bot | undefined;
  answered: boolean;
  onSent: () => void;
}) {
  const { item } = props;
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
    case "pr-ready":
      return props.environmentId === null ? null : (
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
    case "between-bots":
      return <InboxDetailPlaceholder item={item} />;
  }
}

export function InboxDetail(props: {
  item: InboxItem;
  environmentId: EnvironmentId | null;
  bot: Bot | undefined;
  projectTitle: string | null;
  answered: boolean;
  onSent: () => void;
  onOpenThread: () => void;
}) {
  const { item } = props;
  const kindLabel = useInboxKindLabel();
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-6">
      <header className="flex items-start gap-4">
        <InboxItemAvatar environmentId={props.environmentId} bot={props.bot} className="size-12" />
        <div className="min-w-0 flex-1">
          <p className={cn("text-xs font-medium", INBOX_KIND_CLASS[item.kind])}>
            {kindLabel(item.kind)}
          </p>
          <h2 className="text-lg font-semibold">{item.title}</h2>
          <p className="flex flex-wrap items-center gap-x-3 text-sm text-muted-foreground">
            {props.bot === undefined ? null : <span>{props.bot.name}</span>}
            {props.projectTitle === null ? null : <span>{props.projectTitle}</span>}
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
