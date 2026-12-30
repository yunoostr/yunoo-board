import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  beginIssueCommentPost,
  editIssueCommentDraft,
  finishIssueCommentPost,
  issueCommentDraftAtom,
} from "@yunoo/client-runtime/state/issues";
import { botThreads } from "@yunoo/client-runtime/state/botStatus";
import type { EnvironmentProject } from "@yunoo/client-runtime/state/models";
import {
  issueTimeline,
  parseLabels,
  safePullRequestUrl,
  YUNOO_ISSUE_PRIORITY_ORDER,
  YUNOO_ISSUE_STATUSES,
} from "@yunoo/client-runtime/yunoo-issues";
import type {
  Bot,
  EnvironmentId,
  ThreadId,
  YunooIssue,
  YunooIssueUpdateInput,
} from "@yunoo/contracts";
import { Link } from "@tanstack/react-router";
import { ExternalLinkIcon, MessageSquareIcon, PencilIcon, PlusIcon, XIcon } from "lucide-react";
import { T, useGT } from "gt-react";
import { useContext, useRef, useState } from "react";

import { useTextFieldSpeech } from "~/speech/useTextFieldSpeech";
import { useQuietThreadShells } from "~/state/entities";
import { useEnvironmentInbox } from "~/state/inbox";
import { useAtomCommand } from "~/state/use-atom-command";
import { useYunooIssueDetail, yunooIssueEnvironment } from "~/state/yunooIssues";
import { StillBotAvatar } from "../../bots/BotAvatar";
import ChatMarkdown from "../../ChatMarkdown";
import { DiffStatLabel } from "../../chat/DiffStatLabel";
import { waitingIssuePlan } from "../../inbox/inbox.logic";
import { ProjectFavicon } from "../../ProjectFavicon";
import { PullRequestGlyph } from "../../pullRequest/pullRequestIcons";
import { PullRequestStateGlyph } from "../../pullRequest/pullRequestPresentation";
import { RelativeTime } from "../../RelativeTime";
import { useBotMood } from "../../sidebar/useBotMood";
import { Button } from "../../ui/button";
import { Input } from "../../ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "../../ui/popover";
import { Spinner } from "../../ui/spinner";
import { Textarea } from "../../ui/textarea";
import { useConfirmYunooIssueStatus } from "../../yunooIssues/useConfirmYunooIssueStatus";
import {
  useActorName,
  useYunooIssueActivityText,
} from "../../yunooIssues/useYunooIssueActivityText";
import { useYunooIssueEditing } from "../../yunooIssues/useYunooIssueEditing";
import { useYunooIssueLabels } from "../../yunooIssues/useYunooIssueLabels";
import { YunooIssueAssigneeMenu } from "../../yunooIssues/YunooIssueAssigneeMenu";
import { YunooIssuePriorityIcon, YunooIssueStatusIcon } from "../../yunooIssues/YunooIssueIcons";
import { ChoiceMenu } from "./ChoiceMenu";
import { CommentField } from "./CommentField";
import { pullRequestAddressName, splitActor } from "./ticket.logic";
import {
  LetterMark,
  TICKET_CARD_ROW_CLASS,
  TICKET_ROW_LINK_CLASS,
  TicketCard,
  TicketComment,
  TicketEvent,
  TicketField,
  TicketLabel,
  TicketLayout,
  TicketSection,
  TicketTimeline,
} from "./TicketLayout";
import { TicketPlan } from "./TicketPlan";

interface TicketProps {
  readonly issue: YunooIssue;
  readonly environmentId: EnvironmentId;
  readonly bots: ReadonlyArray<Bot>;
}

type Patch = (fields: Partial<YunooIssueUpdateInput>) => Promise<boolean>;

function SaveError() {
  return (
    <p role="alert" className="text-xs text-destructive">
      <T>Not saved. It will try again as you type or when you leave the field.</T>
    </p>
  );
}

function Labels({ issue, patch }: { readonly issue: YunooIssue; readonly patch: Patch }) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  // The issue holds its labels as one list, and another window can change it too. What was changed
  // here counts only until a read shows it, so a later read is never rewritten from memory.
  const [changes, setChanges] = useState<ReadonlyArray<{ name: string; on: boolean }>>([]);
  const waiting = changes.filter(({ name, on }) => issue.labels.includes(name) !== on);
  if (waiting.length !== changes.length) setChanges(waiting);
  const labels = [
    ...issue.labels.filter((name) => !waiting.some((change) => change.name === name)),
    ...waiting.flatMap(({ name, on }) => (on ? [name] : [])),
  ];
  const change = (names: ReadonlyArray<string>, on: boolean) => {
    const kept = labels.filter((name) => !names.includes(name));
    const made = names.map((name) => ({ name, on }));
    setChanges([...waiting.filter(({ name }) => !names.includes(name)), ...made]);
    void patch({ labels: on ? [...kept, ...names] : kept }).then((saved) => {
      if (!saved) setChanges((current) => current.filter((entry) => !made.includes(entry)));
    });
  };
  const add = () => {
    const added = parseLabels(text).filter((name) => !labels.includes(name));
    setText("");
    if (added.length > 0) change(added, true);
  };
  return (
    <TicketSection title={gt`Labels`}>
      <div className="flex flex-wrap items-center gap-1.5">
        {labels.map((name) => (
          <TicketLabel
            key={name}
            removeLabel={gt`Remove the label ${{ name }}`}
            onRemove={() => change([name], false)}
          >
            {name}
          </TicketLabel>
        ))}
        <Popover
          open={open}
          onOpenChange={(next) => {
            setOpen(next);
            // Leaving the field keeps what was typed, as every other field of the page does.
            if (!next) add();
          }}
        >
          <PopoverTrigger
            aria-label={gt`Add labels`}
            render={
              <button
                type="button"
                className="flex h-6 w-6.5 cursor-pointer items-center justify-center rounded-nd-control border border-dashed border-nd-line-selected text-nd-text-muted outline-none hover:text-nd-text focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              />
            }
          >
            <PlusIcon aria-hidden className="size-3.5" />
          </PopoverTrigger>
          <PopoverPopup align="start" className="w-64">
            <Input
              autoFocus
              size="sm"
              aria-label={gt`Labels`}
              placeholder={gt`bug, ui`}
              value={text}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                event.preventDefault();
                add();
              }}
            />
          </PopoverPopup>
        </Popover>
      </div>
    </TicketSection>
  );
}

function PullRequestAddress({
  issue,
  patch,
}: {
  readonly issue: YunooIssue;
  readonly patch: Patch;
}) {
  const gt = useGT();
  const [text, setText] = useState("");
  const url = safePullRequestUrl(issue.pullRequestUrl);
  const address = text.trim();
  const { repository, number } = url === null ? NO_ADDRESS : pullRequestAddressName(url);
  return (
    <TicketSection title={gt`Pull request`}>
      {url === null ? (
        <Input
          aria-label={gt`Pull request`}
          aria-invalid={address !== "" && safePullRequestUrl(address) === null}
          placeholder={gt`Paste its address`}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onBlur={() => {
            if (address === "" || safePullRequestUrl(address) === null) return;
            void patch({ pullRequestUrl: address }).then((saved) => {
              if (saved) setText("");
            });
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
          }}
        />
      ) : (
        <div className="flex h-9 items-center gap-1 rounded-nd-row border border-nd-line ps-3 pe-1.5">
          <span className="min-w-0 flex-1 truncate">
            {number === null ? repository : `${repository}, ${number}`}
          </span>
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={gt`Open the pull request`}
            render={<a href={url} target="_blank" rel="noreferrer" />}
          >
            <ExternalLinkIcon aria-hidden />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={gt`Unlink the pull request`}
            onClick={() => void patch({ pullRequestUrl: null })}
          >
            <XIcon aria-hidden />
          </Button>
        </div>
      )}
    </TicketSection>
  );
}

const NO_ADDRESS = { repository: "", number: null } as const;

function Fields({
  issue,
  environmentId,
  bots,
  project,
  patch,
}: TicketProps & { readonly project: EnvironmentProject | undefined; readonly patch: Patch }) {
  const gt = useGT();
  const labels = useYunooIssueLabels();
  const confirmStatus = useConfirmYunooIssueStatus();
  const statuses = YUNOO_ISSUE_STATUSES.map((status) => ({
    value: status,
    label: labels.status[status],
    icon: <YunooIssueStatusIcon status={status} />,
  }));
  const priorities = YUNOO_ISSUE_PRIORITY_ORDER.map((priority) => ({
    value: priority,
    label: labels.priority[priority],
    icon: <YunooIssuePriorityIcon priority={priority} />,
  }));
  return (
    <>
      <TicketCard aria-label={gt`Properties`} data-testid="yunoo-issue-properties">
        <TicketField label={gt`Status`}>
          <ChoiceMenu
            label={gt`Status`}
            value={{
              value: issue.status,
              label: labels.status[issue.status],
              icon: <YunooIssueStatusIcon status={issue.status} />,
            }}
            choices={statuses}
            onChange={(value) => {
              const status = YUNOO_ISSUE_STATUSES.find((entry) => entry === value);
              if (status === undefined || status === issue.status) return;
              void confirmStatus(issue, status, bots).then((confirmed) => {
                if (confirmed) void patch({ status });
              });
            }}
          />
        </TicketField>
        <TicketField label={gt`Priority`}>
          <ChoiceMenu
            label={gt`Priority`}
            value={{
              value: issue.priority,
              label: labels.priority[issue.priority],
              icon: <YunooIssuePriorityIcon priority={issue.priority} />,
            }}
            choices={priorities}
            onChange={(value) => {
              const priority = YUNOO_ISSUE_PRIORITY_ORDER.find((entry) => entry === value);
              if (priority !== undefined && priority !== issue.priority) void patch({ priority });
            }}
          />
        </TicketField>
        <TicketField label={gt`Assignee`}>
          <span className="-me-2 flex min-w-0">
            <YunooIssueAssigneeMenu
              issue={issue}
              environmentId={environmentId}
              bots={bots}
              withName
            />
          </span>
        </TicketField>
        <TicketField label={gt`Project`}>
          {project === undefined ? null : (
            <>
              <ProjectFavicon project={project} className="size-4.5 rounded-sm" />
              <span className="truncate">{project.title}</span>
            </>
          )}
        </TicketField>
      </TicketCard>
      <Labels issue={issue} patch={patch} />
      <PullRequestAddress issue={issue} patch={patch} />
    </>
  );
}

/** What the assigned bot has so far: the thread the issue started for it and the linked pull request. */
function BotWork({
  issue,
  bot,
  environmentId,
  threadId,
}: {
  readonly issue: YunooIssue;
  readonly bot: Bot;
  readonly environmentId: EnvironmentId;
  /** The thread of the issue's latest `task` activity entry. */
  readonly threadId: ThreadId | null;
}) {
  const gt = useGT();
  const shells = useQuietThreadShells();
  const threads = botThreads(shells, environmentId, bot.id);
  const mood = useBotMood(threads);
  const known = threads.some((thread) => thread.id === threadId);
  const task = known
    ? shells.find((shell) => shell.id === threadId && shell.environmentId === environmentId)
    : undefined;
  const url = safePullRequestUrl(issue.pullRequestUrl);
  // The issue holds only the address: the thread knows the rest when it opened the pull request.
  const snapshot = task?.pullRequests?.find((link) => link.url === url)?.snapshot ?? null;
  const { repository, number } = url === null ? NO_ADDRESS : pullRequestAddressName(url);
  return (
    <TicketSection title={gt`${{ name: bot.name }}'s work`} data-testid="yunoo-issue-bot-work">
      <TicketCard>
        <li className={`relative ${TICKET_CARD_ROW_CLASS}`}>
          {task === undefined ? (
            <>
              <MessageSquareIcon aria-hidden className="size-4 text-nd-text-muted" />
              <span className="text-nd-text-muted">{gt`No task started yet`}</span>
            </>
          ) : (
            <>
              <StillBotAvatar environmentId={environmentId} bot={bot} size={18} state={mood} />
              <Link
                to="/$environmentId/$threadId"
                params={{ environmentId: task.environmentId, threadId: task.id }}
                className={TICKET_ROW_LINK_CLASS}
              >
                {task.title}
              </Link>
              <span className="shrink-0 text-xs text-nd-text-faint">
                <RelativeTime timestamp={task.updatedAt} />
              </span>
            </>
          )}
        </li>
        <li className={`relative ${TICKET_CARD_ROW_CLASS}`}>
          {url === null ? (
            <>
              <PullRequestGlyph.pullRequest aria-hidden className="size-4 text-nd-text-muted" />
              <span className="text-nd-text-muted">{gt`No pull request linked yet`}</span>
            </>
          ) : (
            <>
              {snapshot === null ? (
                <PullRequestGlyph.pullRequest aria-hidden className="size-4 text-nd-text-muted" />
              ) : (
                <PullRequestStateGlyph state={snapshot.state} isDraft={snapshot.isDraft} />
              )}
              <a href={url} target="_blank" rel="noreferrer" className={TICKET_ROW_LINK_CLASS}>
                {snapshot?.title ?? repository}
              </a>
              {snapshot?.additions === undefined || snapshot.deletions === undefined ? null : (
                <DiffStatLabel
                  layout="inline"
                  className="shrink-0 text-xs"
                  additions={snapshot.additions}
                  deletions={snapshot.deletions}
                />
              )}
              {number === null ? null : (
                <span className="shrink-0 text-xs text-nd-text-faint">{gt`PR ${{ number }}`}</span>
              )}
            </>
          )}
        </li>
      </TicketCard>
    </TicketSection>
  );
}

function Activity({ issue, environmentId, bots }: TicketProps) {
  const gt = useGT();
  const detail = useYunooIssueDetail(environmentId, issue.id);
  const nameOf = useActorName(bots);
  const describe = useYunooIssueActivityText(bots);
  const event = (key: string, actor: string, sentence: string, timestamp: string) => {
    const [name, rest] = splitActor(sentence, actor);
    return (
      <TicketEvent key={key} time={<RelativeTime timestamp={timestamp} />}>
        <span className="text-nd-text">{name}</span>
        {rest}
      </TicketEvent>
    );
  };
  if (detail.data === null) {
    return detail.error === null ? (
      <Spinner tone="muted" />
    ) : (
      <div role="alert" className="flex items-center gap-2 text-destructive">
        <span className="min-w-0 flex-1">{detail.error}</span>
        <Button size="sm" variant="outline" onClick={detail.refresh}>
          <T>Retry</T>
        </Button>
      </div>
    );
  }
  const creator = nameOf(issue.createdBy);
  return (
    <TicketTimeline data-testid="yunoo-issue-timeline">
      {event(
        "created",
        creator,
        issue.createdBy.type === "owner"
          ? gt`You created the issue`
          : gt`${{ actor: creator }} created the issue`,
        issue.createdAt,
      )}
      {issueTimeline(detail.data.comments, detail.data.activity).map((item) => {
        if (item.kind === "activity") {
          const { actor, text } = describe(item.entry);
          return event(item.entry.id, actor, text, item.entry.createdAt);
        }
        const { author } = item.entry;
        const bot =
          author.type === "bot" ? bots.find((entry) => entry.id === author.botId) : undefined;
        const name = nameOf(author);
        return (
          <TicketComment
            key={item.entry.id}
            data-testid="yunoo-issue-comment"
            avatar={
              bot === undefined ? (
                <LetterMark name={name} />
              ) : (
                <StillBotAvatar environmentId={environmentId} bot={bot} size={24} />
              )
            }
            name={name}
            time={<RelativeTime timestamp={item.entry.createdAt} />}
          >
            <ChatMarkdown text={item.entry.body} cwd={undefined} parseRawHtml={false} />
          </TicketComment>
        );
      })}
    </TicketTimeline>
  );
}

/** Its draft outlives the page, so opening another issue or another page loses nothing. */
function NewComment({ issue, environmentId }: Omit<TicketProps, "bots">) {
  const gt = useGT();
  const registry = useContext(RegistryContext);
  const draftAtom = issueCommentDraftAtom(environmentId, `yunoo:${issue.id}`);
  const { body, posting } = useAtomValue(draftAtom);
  const comment = useAtomCommand(yunooIssueEnvironment.comment);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const setBody = (next: string) => editIssueCommentDraft(registry, draftAtom, { body: next });
  const speech = useTextFieldSpeech({
    environmentId,
    projectId: issue.projectId,
    ownerKey: JSON.stringify(["yunoo-issue-comment", environmentId, issue.id]),
    text: body,
    textareaRef,
    onTextChange: setBody,
    disabled: posting,
  });
  const send = async (text: string) => {
    const pending = beginIssueCommentPost(registry, draftAtom, text.trim());
    if (pending === null) return;
    const result = await comment({ environmentId, input: { id: issue.id, body: pending.body } });
    finishIssueCommentPost(registry, draftAtom, pending, result._tag === "Success");
  };
  return (
    <CommentField
      textareaRef={textareaRef}
      value={body}
      onChange={setBody}
      onSubmit={() => speech.submitAfterDictation((text) => void send(text))}
      speech={speech}
      locked={posting}
      sending={posting}
      submitDisabled={
        speech.preparing || (body.trim() === "" && !speech.blocksSubmission) || posting
      }
      label={gt({ context: "noun, field of an issue" })`Comment`}
      placeholder={gt`Write a comment`}
    />
  );
}

/** The page of one of Yunoo's own issues. */
export function YunooTicket(
  props: TicketProps & { readonly project: EnvironmentProject | undefined },
) {
  const gt = useGT();
  const { issue, environmentId, bots } = props;
  const { patch, title, description } = useYunooIssueEditing(environmentId, issue);
  const [editing, setEditing] = useState(false);
  const { assignee } = issue;
  const bot =
    assignee?.type === "bot" ? bots.find((entry) => entry.id === assignee.botId) : undefined;
  const activity = useYunooIssueDetail(environmentId, issue.id).data?.activity ?? [];
  const task = activity.findLast((entry) => entry.change.field === "task")?.change;
  const plan = waitingIssuePlan(useEnvironmentInbox(), environmentId, issue.id);
  return (
    <TicketLayout
      title={
        <div className="flex flex-col gap-2">
          <textarea
            rows={1}
            maxLength={300}
            aria-label={gt`Title`}
            className="field-sizing-content w-full resize-none bg-transparent text-xl font-semibold outline-none"
            value={title.text}
            onChange={(event) => title.change(event.target.value.replaceAll("\n", " "))}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
              event.preventDefault();
              event.currentTarget.blur();
            }}
            onBlur={() => void title.commit()}
          />
          {title.failed ? <SaveError /> : null}
        </div>
      }
      fields={<Fields {...props} patch={patch} />}
    >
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
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              {description.text.trim() === "" ? (
                <p className="text-nd-text-muted">
                  <T>No description</T>
                </p>
              ) : (
                <ChatMarkdown text={description.text} cwd={undefined} parseRawHtml={false} />
              )}
            </div>
            <Button
              variant="ghost-muted"
              size="icon-xs"
              aria-label={gt`Edit description`}
              onClick={() => setEditing(true)}
            >
              <PencilIcon aria-hidden />
            </Button>
          </div>
        )}
        {description.failed ? <SaveError /> : null}
      </div>
      {plan === undefined ? null : (
        <TicketPlan
          key={`${plan.id}:${plan.failed === true}`}
          plan={plan}
          environmentId={environmentId}
          title={issue.title}
          botName={bot?.name}
        />
      )}
      {bot === undefined ? null : (
        <BotWork
          issue={issue}
          bot={bot}
          environmentId={environmentId}
          threadId={task?.field === "task" ? task.threadId : null}
        />
      )}
      <TicketSection title={gt`Activity`}>
        <Activity issue={issue} environmentId={environmentId} bots={bots} />
        <NewComment issue={issue} environmentId={environmentId} />
      </TicketSection>
    </TicketLayout>
  );
}
