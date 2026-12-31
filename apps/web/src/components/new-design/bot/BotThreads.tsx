import { scopeProjectRef } from "@yunoo/client-runtime/environment";
import {
  type BotThread,
  botLineMessage,
  latestBotMessage,
} from "@yunoo/client-runtime/state/botStatus";
import { AuthOrchestrationOperateScope, type Bot, type EnvironmentId } from "@yunoo/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { PlusIcon, SearchIcon } from "~/icons";
import { useState } from "react";

import { useStartBotThread } from "~/hooks/useStartBotThread";
import { useProject } from "~/state/entities";
import { useEnvironmentScope } from "~/state/session";
import { splitBotTasks } from "../../bots/botProfile.logic";
import { ThreadDot, useThreadDot } from "../../ThreadDot";
import { EmptyState } from "../EmptyState";
import { PageButton } from "../PageButton";
import { PageInput } from "../PageInput";
import { Block, BlockEmpty, FramedList, FramedRow } from "./Block";
import { ShortTime } from "./botTimes";

function ThreadRow({ thread }: { readonly thread: BotThread }) {
  const navigate = useNavigate();
  const m = useMessages();
  const { state, label } = useThreadDot(thread);
  const project = useProject(scopeProjectRef(thread.environmentId, thread.projectId));
  return (
    <FramedRow
      icon={<ThreadDot state={state} label={label} />}
      description={botLineMessage(
        { message: latestBotMessage([thread]), role: "", hasLead: true },
        m,
      )}
      end={
        <span className="flex items-center gap-4">
          {/* A thread with no project says nothing here: no "No project". */}
          {project === null || project.isScratch ? null : (
            <span className="truncate max-sm:hidden">{project.title}</span>
          )}
          <span className="min-w-13 shrink-0 text-end">
            <ShortTime at={thread.updatedAt} />
          </span>
        </span>
      }
      onClick={() =>
        void navigate({
          to: "/$environmentId/$threadId",
          params: { environmentId: thread.environmentId, threadId: thread.id },
        })
      }
    >
      {thread.title}
    </FramedRow>
  );
}

function ThreadGroup(props: {
  readonly title: string;
  readonly threads: ReadonlyArray<BotThread>;
}) {
  if (props.threads.length === 0) return null;
  return (
    <Block title={props.title} count={props.threads.length}>
      <FramedList>
        {props.threads.map((thread) => (
          <ThreadRow key={thread.id} thread={thread} />
        ))}
      </FramedList>
    </Block>
  );
}

/** Every thread of a bot, those it works on first. */
export function BotThreads(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly threads: ReadonlyArray<BotThread>;
}) {
  const gt = useGT();
  const { bot, environmentId, threads } = props;
  const [query, setQuery] = useState("");
  const { start } = useStartBotThread();
  const canStart = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const newThread = canStart ? (
    <PageButton onClick={() => void start({ environmentId, bot })}>
      <PlusIcon aria-hidden />
      {gt`New thread`}
    </PageButton>
  ) : null;
  if (threads.length === 0) {
    return <EmptyState title={gt`${{ name: bot.name }} has no thread yet.`} action={newThread} />;
  }
  const words = query.trim().toLocaleLowerCase();
  const found = threads.filter((thread) => thread.title.toLocaleLowerCase().includes(words));
  const { inProgress, done } = splitBotTasks(found);
  const search = gt`Search threads`;
  return (
    <>
      <div className="mb-5 flex items-center gap-2">
        <span className="relative me-auto w-full max-w-70 min-w-0">
          <SearchIcon
            aria-hidden
            className="pointer-events-none absolute start-2.5 top-2 size-3.5 text-nd-text-muted"
          />
          <PageInput
            type="search"
            className="h-7.5 ps-8"
            aria-label={search}
            placeholder={search}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </span>
        {newThread}
      </div>
      {found.length === 0 ? <BlockEmpty>{gt`No thread has this name.`}</BlockEmpty> : null}
      <ThreadGroup title={gt`In progress`} threads={inProgress} />
      <ThreadGroup
        title={gt({ context: "heading above the threads a bot is done with" })`Finished`}
        threads={done}
      />
    </>
  );
}
