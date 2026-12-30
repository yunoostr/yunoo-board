import type { Bot, EnvironmentId, ThreadId, YunooIssue } from "@yunoo/contracts";
import { Link } from "@tanstack/react-router";
import { useGT } from "gt-react";
import { MessageSquareIcon } from "lucide-react";

import { useVisibleThreadShells } from "~/state/entities";
import { RelativeTime } from "../RelativeTime";
import { StillBotAvatar } from "../bots/BotAvatar";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";
import { botThreads } from "@yunoo/client-runtime/state/botStatus";
import { useBotMood } from "../sidebar/useBotMood";
import { safePullRequestUrl } from "@yunoo/client-runtime/yunoo-issues";

/** What the assigned bot has so far: the task the issue started for it and the linked pull request. */
export function YunooIssueBotWork(props: {
  readonly issue: YunooIssue;
  readonly bot: Bot;
  readonly environmentId: EnvironmentId | null;
  /** The task of the issue's latest `task` activity entry. */
  readonly threadId: ThreadId | null;
}) {
  const gt = useGT();
  const { issue, bot } = props;
  const threads = botThreads(useVisibleThreadShells(), props.environmentId, bot.id);
  const mood = useBotMood(threads);
  const task = threads.find((thread) => thread.id === props.threadId);
  const pullRequestUrl = safePullRequestUrl(issue.pullRequestUrl);

  return (
    <section
      data-testid="yunoo-issue-bot-work"
      aria-label={gt`${{ name: bot.name }}'s work`}
      className="rounded-lg border"
    >
      <h2 className="flex items-center gap-2 border-b px-3 py-2 text-sm font-medium">
        <StillBotAvatar environmentId={props.environmentId} bot={bot} size={20} state={mood} />
        {gt`${{ name: bot.name }}'s work`}
      </h2>
      <ul className="divide-y text-sm">
        <li className="flex items-center gap-2 px-3 py-2">
          <MessageSquareIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          {task === undefined ? (
            <span className="text-muted-foreground">{gt`No task started yet`}</span>
          ) : (
            <>
              <Link
                to="/$environmentId/$threadId"
                params={{ environmentId: task.environmentId, threadId: task.id }}
                className="min-w-0 flex-1 truncate font-medium hover:underline"
              >
                {task.title}
              </Link>
              <span className="shrink-0 text-xs text-muted-foreground">
                <RelativeTime timestamp={task.updatedAt} />
              </span>
            </>
          )}
        </li>
        <li className="flex items-center gap-2 px-3 py-2">
          <PullRequestGlyph.pullRequest
            aria-hidden
            className="size-4 shrink-0 text-muted-foreground"
          />
          {pullRequestUrl === null ? (
            <span className="text-muted-foreground">{gt`No pull request linked yet`}</span>
          ) : (
            <a
              href={pullRequestUrl}
              target="_blank"
              rel="noreferrer"
              className="min-w-0 flex-1 truncate font-medium hover:underline"
            >
              {pullRequestUrl}
            </a>
          )}
        </li>
      </ul>
    </section>
  );
}
