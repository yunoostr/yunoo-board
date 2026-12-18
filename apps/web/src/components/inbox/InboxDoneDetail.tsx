import type {
  BotId,
  EnvironmentId,
  InboxItem,
  OrchestrationV2Run,
  ThreadPullRequestLink,
} from "@yunoo/contracts";
import { T, useGT } from "gt-react";

import { useEnvironmentBots } from "~/state/bots";
import { useEnvironmentThread } from "~/state/threads";
import ChatMarkdown from "../ChatMarkdown";
import { findEnvironmentBot } from "../bots/botAddress.logic";
import { PullRequestGlyph } from "../pullRequest/pullRequestIcons";

const isWorking = (run: Pick<OrchestrationV2Run, "status">) =>
  run.status === "preparing" ||
  run.status === "queued" ||
  run.status === "starting" ||
  run.status === "running";

const sameText = (left: string, right: string) => left.toLowerCase() === right.toLowerCase();

/** The pull request the item is about, found by host, repository and number among the thread's. */
const itemPullRequestLink = (
  item: InboxItem,
  links: ReadonlyArray<ThreadPullRequestLink>,
): ThreadPullRequestLink | undefined => {
  if (item.kind !== "pr-ready") return undefined;
  const { host, repository, number } = item.pullRequest;
  return links.find(
    (link) =>
      link.number === number && sameText(link.repository, repository) && sameText(link.host, host),
  );
};

/** What the thread and its pull request are doing now, read from the state the client holds. */
export function InboxDoneDetail(props: {
  readonly item: InboxItem;
  readonly environmentId: EnvironmentId;
}) {
  const { item, environmentId } = props;
  const gt = useGT();
  const { entries: botEntries } = useEnvironmentBots();
  const thread = useEnvironmentThread(environmentId, item.threadId);
  const projection = thread.data._tag === "Some" ? thread.data.value : null;
  const botName = (id: BotId | null) =>
    (id === null ? null : findEnvironmentBot(botEntries, environmentId, id)?.bot.name) ?? gt`A bot`;
  const bot = botName(item.botId);
  const ticket = item.ticket?.label ?? item.ticket?.title ?? item.title;

  // The last run says what the bot does now; an earlier one says nothing about it.
  const latestRun = (projection?.runs ?? []).reduce<OrchestrationV2Run | null>(
    (latest, run) => (latest === null || run.ordinal > latest.ordinal ? run : latest),
    null,
  );
  const working = latestRun !== null && isWorking(latestRun);
  const lastMessage = projection?.messages
    .filter((message) => message.role === "assistant" && message.text.trim() !== "")
    .at(-1);
  const firstLine = lastMessage?.text.trim().split("\n")[0] ?? "";

  const pullRequest =
    projection === null
      ? undefined
      : itemPullRequestLink(item, projection.thread.pullRequests ?? []);
  const pullRequestState = pullRequest?.snapshot?.state;
  const closed = thread.status === "deleted" || projection?.thread.archivedAt != null;

  const runLine = () => {
    if (latestRun === null) return null;
    if (working) return <p>{gt`${{ bot }} is working on ${{ ticket }}`}</p>;
    switch (latestRun.status) {
      case "completed":
        return (
          <div className="flex flex-col gap-1">
            <p>{gt`${{ bot }} finished`}</p>
            {firstLine === "" ? null : (
              <ChatMarkdown
                text={firstLine}
                cwd={undefined}
                environmentId={environmentId}
                parseRawHtml={false}
              />
            )}
          </div>
        );
      case "failed":
        return <p>{gt`${{ bot }} failed`}</p>;
      case "interrupted":
      case "cancelled":
        return <p>{gt`${{ bot }} was stopped`}</p>;
      default:
        return null;
    }
  };

  return (
    <div className="flex flex-col gap-3 text-sm">
      {runLine()}
      {pullRequest === undefined ||
      pullRequestState === undefined ||
      pullRequestState === "open" ? null : (
        <a
          href={pullRequest.url}
          target="_blank"
          rel="noreferrer"
          className="flex items-center gap-1.5 self-start text-info-foreground underline-offset-2 hover:underline"
        >
          <PullRequestGlyph.link className="size-4" aria-hidden />
          {pullRequestState === "merged"
            ? gt`PR #${{ number: pullRequest.number }} is merged`
            : gt`PR #${{ number: pullRequest.number }} was closed`}
        </a>
      )}
      {closed ? (
        <p>
          <T>The thread is closed</T>
        </p>
      ) : null}
      {working ? (
        <p className="text-muted-foreground">
          <T>You'll get a question here if it needs you.</T>
        </p>
      ) : null}
    </div>
  );
}
