import { scopeProjectRef } from "@yunoo/client-runtime/environment";
import type { BotMessage, EnvironmentId, ProjectId, ThreadId } from "@yunoo/contracts";
import { useGT } from "gt-react";

import { cn } from "~/lib/utils";
import { useProject } from "../../state/entities";
import ChatMarkdown from "../ChatMarkdown";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { Badge } from "../ui/badge";
import { InlineButton } from "../ui/button";
import type { TimelineRowSharedState } from "./timelineRowContext";
import { MESSAGE_HEADING_LEVEL } from "./TimelineRowParts";

/** What a bot's message needs from where it is read: the conversation, or the panel over the composer. */
export type BotMailBodyView = Pick<
  TimelineRowSharedState,
  | "activeThreadEnvironmentId"
  | "markdownCwd"
  | "onImageExpand"
  | "onOpenThread"
  | "openPullRequest"
  | "skills"
  | "threadRef"
  | "timestampFormat"
>;

function MailProjectLink(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
}) {
  const project = useProject(scopeProjectRef(props.environmentId, props.projectId));
  return project === null ? null : (
    <Badge variant="secondary" size="default">
      {project.title}
    </Badge>
  );
}

/**
 * The full text a bot wrote, set apart from the person's own words, and what it links to. With
 * `subject`, the line above already opened a frame around it and showed no subject.
 */
export function BotMailBody({
  message,
  senderName,
  view,
  subject,
}: {
  readonly message: Pick<BotMessage, "body" | "links" | "fromOwner"> & {
    readonly senderThreadId: ThreadId | null;
  };
  readonly senderName: string;
  readonly view: BotMailBodyView;
  readonly subject?: string;
}) {
  const gt = useGT();
  const environmentId = view.activeThreadEnvironmentId;
  const { projectId, pullRequestUrl, threadId } = message.links;
  const taskId = message.senderThreadId;
  return (
    <>
      <div className={subject === undefined ? "border-s-2 ps-3" : undefined}>
        <div className={cn("text-muted-foreground", subject ? "mb-2 text-xs" : "mb-1 text-2xs")}>
          <p>
            {message.fromOwner === true
              ? gt`Written by you, in place of ${{ name: senderName }}`
              : gt`Written by ${{ name: senderName }}, not by you`}
          </p>
          {subject === undefined ? null : (
            <p>{gt({ context: "subject of a message between bots" })`Subject: ${{ subject }}`}</p>
          )}
        </div>
        <ChatMarkdown
          text={message.body}
          cwd={view.markdownCwd}
          threadRef={view.threadRef ?? undefined}
          lineBreaks
          skills={view.skills}
          headingLevelOffset={MESSAGE_HEADING_LEVEL}
          onImageExpand={view.onImageExpand}
        />
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {taskId === null ? null : (
          <InlineButton onClick={() => view.onOpenThread(taskId, environmentId)} tone="muted">
            {gt`Open ${{ name: senderName }}'s task`}
          </InlineButton>
        )}
        {threadId === undefined || threadId === taskId ? null : (
          <InlineButton onClick={() => view.onOpenThread(threadId, environmentId)} tone="muted">
            {gt`Open linked thread`}
          </InlineButton>
        )}
        {pullRequestUrl === undefined ? null : (
          <InlineButton
            onClick={(event) => view.openPullRequest(event, pullRequestUrl)}
            tone="muted"
          >
            <PullRequestGlyph.pullRequest className="size-3.5" aria-hidden />
            {gt`Pull request`}
          </InlineButton>
        )}
        {projectId === undefined ? null : (
          <MailProjectLink environmentId={environmentId} projectId={projectId} />
        )}
      </div>
    </>
  );
}
