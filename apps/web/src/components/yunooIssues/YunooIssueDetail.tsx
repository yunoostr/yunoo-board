import type {
  Bot,
  EnvironmentId,
  InboxIssuePlanItem,
  ProjectId,
  YunooIssue,
  YunooIssueActivity,
  YunooIssueActor,
  YunooIssueUpdateInput,
} from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import { useBlocker } from "@tanstack/react-router";
import { ExternalLinkIcon, PencilIcon } from "lucide-react";
import { useState } from "react";

import { requestConfirmDialog } from "~/confirmDialog";
import { useEnvironmentInbox } from "~/state/inbox";
import { useYunooIssueDetail, yunooIssueEnvironment } from "~/state/yunooIssues";
import { useAtomCommand } from "~/state/use-atom-command";
import ChatMarkdown from "../ChatMarkdown";
import { RelativeTime } from "../RelativeTime";
import { StillBotAvatar } from "../bots/BotAvatar";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Spinner } from "../ui/spinner";
import { Textarea } from "../ui/textarea";
import type { EnvironmentInboxItem } from "../inbox/inbox.logic";
import { InboxIssuePlanDetail } from "../inbox/InboxIssuePlanDetail";
import { YunooIssueAssigneeMenu } from "./YunooIssueAssigneeMenu";
import { YunooIssueBotWork } from "./YunooIssueBotWork";
import { YunooIssuePriorityIcon, YunooIssueStatusIcon } from "./YunooIssueIcons";
import { useAutosavedText } from "./useAutosavedText";
import { useConfirmYunooIssueStatus } from "./useConfirmYunooIssueStatus";
import { useYunooIssueLabels } from "./useYunooIssueLabels";
import {
  YUNOO_ISSUE_PRIORITY_ORDER,
  YUNOO_ISSUE_STATUSES,
  issueTimeline,
  parseLabels,
  safePullRequestUrl,
} from "./yunooIssues.logic";

interface DetailProps {
  readonly issue: YunooIssue;
  readonly environmentId: EnvironmentId;
  readonly bots: ReadonlyArray<Bot>;
  readonly projects: ReadonlyArray<{ readonly id: ProjectId; readonly title: string }>;
}

function useActorName(bots: ReadonlyArray<Bot>) {
  const gt = useGT();
  return (actor: YunooIssueActor | null, subject = true): string => {
    if (actor === null) return gt`nobody`;
    if (actor.type === "owner") return subject ? gt`You` : gt`Me`;
    return bots.find((bot) => bot.id === actor.botId)?.name ?? gt`a deleted bot`;
  };
}

function Property(props: { readonly label: string; readonly children: React.ReactNode }) {
  return (
    <div className="flex min-h-8 items-center gap-2">
      <span className="w-20 shrink-0 text-xs text-muted-foreground">{props.label}</span>
      <div className="min-w-0 flex-1">{props.children}</div>
    </div>
  );
}

function SaveError() {
  return (
    <p role="alert" className="-mt-4 text-xs text-destructive">
      <T>Not saved. It will try again as you type or when you leave the field.</T>
    </p>
  );
}

function Markdown(props: { readonly text: string }) {
  return (
    <div className="text-sm">
      <ChatMarkdown text={props.text} cwd={undefined} parseRawHtml={false} />
    </div>
  );
}

function Properties(
  props: DetailProps & {
    readonly patch: (fields: Partial<YunooIssueUpdateInput>) => Promise<boolean>;
  },
) {
  const gt = useGT();
  const labels = useYunooIssueLabels();
  const { issue, bots, patch } = props;
  const confirmStatus = useConfirmYunooIssueStatus();
  const [labelText, setLabelText] = useState<string | null>(null);
  const [pullRequestText, setPullRequestText] = useState<string | null>(null);

  const project = props.projects.find((candidate) => candidate.id === issue.projectId);
  const pullRequestUrl = safePullRequestUrl(issue.pullRequestUrl);
  const pullRequestShown = pullRequestText ?? issue.pullRequestUrl ?? "";
  const pullRequestInvalid =
    pullRequestText !== null &&
    pullRequestText.trim() !== "" &&
    safePullRequestUrl(pullRequestText.trim()) === null;

  return (
    <div className="flex flex-col gap-1" data-testid="yunoo-issue-properties">
      <Property label={gt`Status`}>
        <Select
          value={issue.status}
          items={labels.status}
          onValueChange={(value) => {
            const status = YUNOO_ISSUE_STATUSES.find((entry) => entry === value);
            if (status === undefined || status === issue.status) return;
            void confirmStatus(issue, status, bots).then((confirmed) => {
              if (confirmed) void patch({ status });
            });
          }}
        >
          <SelectTrigger size="sm" variant="ghost" aria-label={gt`Status`} className="w-full">
            <span className="flex items-center gap-2">
              <YunooIssueStatusIcon status={issue.status} />
              <SelectValue />
            </span>
          </SelectTrigger>
          <SelectPopup>
            {YUNOO_ISSUE_STATUSES.map((entry) => (
              <SelectItem key={entry} value={entry}>
                <span className="flex items-center gap-2">
                  <YunooIssueStatusIcon status={entry} />
                  {labels.status[entry]}
                </span>
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      </Property>
      <Property label={gt`Priority`}>
        <Select
          value={issue.priority}
          items={labels.priority}
          onValueChange={(value) => {
            const priority = YUNOO_ISSUE_PRIORITY_ORDER.find((entry) => entry === value);
            if (priority !== undefined && priority !== issue.priority) void patch({ priority });
          }}
        >
          <SelectTrigger size="sm" variant="ghost" aria-label={gt`Priority`} className="w-full">
            <span className="flex items-center gap-2">
              <YunooIssuePriorityIcon priority={issue.priority} />
              <SelectValue />
            </span>
          </SelectTrigger>
          <SelectPopup>
            {YUNOO_ISSUE_PRIORITY_ORDER.map((entry) => (
              <SelectItem key={entry} value={entry}>
                <span className="flex items-center gap-2">
                  <YunooIssuePriorityIcon priority={entry} />
                  {labels.priority[entry]}
                </span>
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      </Property>
      <Property label={gt`Assignee`}>
        <YunooIssueAssigneeMenu
          issue={issue}
          environmentId={props.environmentId}
          bots={bots}
          withName
        />
      </Property>
      <Property label={gt`Labels`}>
        <Input
          size="sm"
          aria-label={gt`Labels`}
          placeholder={gt`bug, ui`}
          value={labelText ?? issue.labels.join(", ")}
          onChange={(event) => setLabelText(event.target.value)}
          onBlur={() => {
            if (labelText === null) return;
            const next = parseLabels(labelText);
            setLabelText(null);
            if (next.join("\n") !== issue.labels.join("\n")) void patch({ labels: next });
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
          }}
        />
      </Property>
      <Property label={gt`Project`}>
        <span className="block truncate px-2.5 text-sm">{project?.title ?? ""}</span>
      </Property>
      <Property label={gt`Pull request`}>
        <div className="flex items-center gap-1">
          <Input
            size="sm"
            aria-label={gt`Pull request`}
            aria-invalid={pullRequestInvalid}
            placeholder={gt`https://…`}
            value={pullRequestShown}
            onChange={(event) => setPullRequestText(event.target.value)}
            onBlur={() => {
              if (pullRequestText === null) return;
              const next = pullRequestText.trim();
              setPullRequestText(null);
              if (next === (issue.pullRequestUrl ?? "")) return;
              if (next === "") void patch({ pullRequestUrl: null });
              else if (safePullRequestUrl(next) !== null) void patch({ pullRequestUrl: next });
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
            }}
          />
          {pullRequestUrl === null ? null : (
            <a
              href={pullRequestUrl}
              target="_blank"
              rel="noreferrer"
              aria-label={gt`Open the pull request`}
              className="shrink-0 text-muted-foreground hover:text-foreground"
            >
              <ExternalLinkIcon aria-hidden className="size-4" />
            </a>
          )}
        </div>
      </Property>
    </div>
  );
}

function ActivityLine(props: {
  readonly item: YunooIssueActivity;
  readonly bots: ReadonlyArray<Bot>;
}) {
  const gt = useGT();
  const labels = useYunooIssueLabels();
  const nameOf = useActorName(props.bots);
  const { change } = props.item;
  const actor = nameOf(props.item.actor);
  const text = (() => {
    switch (change.field) {
      case "status":
        return gt`${{ actor }} moved the issue from ${{ from: labels.status[change.from] }} to ${{ to: labels.status[change.to] }}`;
      case "priority":
        return gt`${{ actor }} set the priority from ${{ from: labels.priority[change.from] }} to ${{ to: labels.priority[change.to] }}`;
      case "assignee":
        return gt`${{ actor }} changed the assignee from ${{ from: nameOf(change.from, false) }} to ${{ to: nameOf(change.to, false) }}`;
      case "pullRequestUrl":
        return change.to === null
          ? gt`${{ actor }} unlinked the pull request`
          : gt`${{ actor }} linked a pull request`;
      case "task":
        return change.state === "started"
          ? gt`${{ actor }} started working on the issue`
          : gt`${{ actor }} stopped working on the issue`;
    }
  })();
  return (
    <li className="flex items-baseline gap-2 text-xs text-muted-foreground">
      <span className="min-w-0 flex-1">{text}</span>
      <RelativeTime timestamp={props.item.createdAt} />
    </li>
  );
}

function Timeline(props: DetailProps) {
  const gt = useGT();
  const detail = useYunooIssueDetail(props.environmentId, props.issue.id);
  const nameOf = useActorName(props.bots);
  const comment = useAtomCommand(yunooIssueEnvironment.comment);
  const [body, setBody] = useState("");
  const [pending, setPending] = useState(false);

  const send = async () => {
    const text = body.trim();
    if (text === "" || pending) return;
    setPending(true);
    const result = await comment({
      environmentId: props.environmentId,
      input: { id: props.issue.id, body: text },
    });
    setPending(false);
    if (result._tag === "Success") setBody("");
  };

  const timeline =
    detail.data === null ? [] : issueTimeline(detail.data.comments, detail.data.activity);
  return (
    <section aria-label={gt`Activity`} className="flex flex-col gap-3">
      <h2 className="text-sm font-medium">
        <T>Activity</T>
      </h2>
      {detail.data === null ? (
        detail.error === null ? (
          <Spinner tone="muted" />
        ) : (
          <div role="alert" className="flex items-center gap-2 text-sm text-destructive">
            <span className="min-w-0 flex-1">{detail.error}</span>
            <Button size="sm" variant="outline" onClick={detail.refresh}>
              <T>Retry</T>
            </Button>
          </div>
        )
      ) : (
        <ul className="flex flex-col gap-3" data-testid="yunoo-issue-timeline">
          {timeline.map((item) => {
            if (item.kind === "activity") {
              return <ActivityLine key={item.entry.id} item={item.entry} bots={props.bots} />;
            }
            const { author } = item.entry;
            const bot =
              author.type === "bot"
                ? props.bots.find((entry) => entry.id === author.botId)
                : undefined;
            return (
              <li
                key={item.entry.id}
                data-testid="yunoo-issue-comment"
                className="rounded-lg border px-3 py-2"
              >
                <div className="mb-1 flex items-center gap-2 text-xs text-muted-foreground">
                  {bot === undefined ? null : (
                    <StillBotAvatar environmentId={props.environmentId} bot={bot} size={16} />
                  )}
                  <span className="font-medium text-foreground">{nameOf(author)}</span>
                  <RelativeTime timestamp={item.entry.createdAt} />
                </div>
                <Markdown text={item.entry.body} />
              </li>
            );
          })}
        </ul>
      )}
      <form
        className="flex flex-col items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <Textarea
          value={body}
          onChange={(event) => setBody(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              void send();
            }
          }}
          placeholder={gt`Leave a comment…`}
          aria-label={gt`Comment`}
          className="min-h-20"
        />
        <Button type="submit" size="sm" disabled={body.trim() === "" || pending}>
          <T>Comment</T>
        </Button>
      </form>
    </section>
  );
}

export function YunooIssueDetail(props: DetailProps) {
  const gt = useGT();
  const { issue, bots } = props;
  const update = useAtomCommand(yunooIssueEnvironment.update);
  const patch = async (fields: Partial<YunooIssueUpdateInput>) => {
    const result = await update({
      environmentId: props.environmentId,
      input: { id: issue.id, ...fields },
    });
    return result._tag === "Success";
  };
  const title = useAutosavedText(issue.title, async (text) =>
    text.trim() === "" ? true : patch({ title: text.trim() }),
  );
  const description = useAutosavedText(issue.description, (text) => patch({ description: text }));
  const [editing, setEditing] = useState(false);
  const unsaved = title.failed || description.failed;
  // Leaving with text that never reached the server, by a link or by closing the tab, asks first.
  useBlocker({
    shouldBlockFn: async () =>
      unsaved &&
      !(await (requestConfirmDialog(
        gt`Leave without saving? The changes to this issue that failed to save are lost.`,
        { variant: "destructive" },
      ) ?? Promise.resolve(false))),
    enableBeforeUnload: () => unsaved,
  });
  const { assignee } = issue;
  const assignedBot =
    assignee?.type === "bot" ? bots.find((bot) => bot.id === assignee.botId) : undefined;
  const activity = useYunooIssueDetail(props.environmentId, issue.id).data?.activity ?? [];
  const task = activity.findLast((entry) => entry.change.field === "task")?.change;
  const plan = useEnvironmentInbox().items.find(
    (entry): entry is EnvironmentInboxItem & { readonly item: InboxIssuePlanItem } =>
      entry.environmentId === props.environmentId &&
      entry.item.kind === "issue-plan" &&
      entry.item.issueId === issue.id,
  )?.item;

  return (
    <div className="scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto grid max-w-5xl gap-8 px-6 py-6 lg:grid-cols-[minmax(0,1fr)_16rem]">
        <aside aria-label={gt`Properties`} className="lg:col-start-2 lg:row-start-1">
          <Properties {...props} patch={patch} />
        </aside>
        <div className="flex min-w-0 flex-col gap-6 lg:col-start-1 lg:row-start-1">
          <input
            maxLength={300}
            aria-label={gt`Title`}
            className="w-full bg-transparent text-xl font-semibold outline-none"
            value={title.text}
            onChange={(event) => title.change(event.target.value)}
            onBlur={() => void title.commit()}
          />
          {title.failed ? <SaveError /> : null}
          <div className="flex flex-col gap-2">
            {editing ? (
              <Textarea
                autoFocus
                aria-label={gt`Description`}
                placeholder={gt`Add a description…`}
                className="min-h-32"
                value={description.text}
                onChange={(event) => description.change(event.target.value)}
                onBlur={() => {
                  void description.commit();
                  setEditing(false);
                }}
              />
            ) : (
              <div className="group relative min-h-8 pe-8">
                {description.text.trim() === "" ? (
                  <p className="text-sm text-muted-foreground">
                    <T>No description</T>
                  </p>
                ) : (
                  <Markdown text={description.text} />
                )}
                <Button
                  variant="ghost"
                  size="icon-xs"
                  className="absolute -end-2 -top-1"
                  aria-label={gt`Edit description`}
                  onClick={() => setEditing(true)}
                >
                  <PencilIcon aria-hidden />
                </Button>
              </div>
            )}
          </div>
          {description.failed ? <SaveError /> : null}
          {assignedBot === undefined ? null : (
            <YunooIssueBotWork
              issue={issue}
              bot={assignedBot}
              environmentId={props.environmentId}
              threadId={task?.field === "task" ? task.threadId : null}
            />
          )}
          {plan === undefined ? null : (
            <section aria-label={gt`Plan to approve`} className="rounded-lg border p-3">
              <InboxIssuePlanDetail
                item={plan}
                environmentId={props.environmentId}
                onSent={() => undefined}
              />
            </section>
          )}
          <Timeline {...props} />
        </div>
      </div>
    </div>
  );
}
