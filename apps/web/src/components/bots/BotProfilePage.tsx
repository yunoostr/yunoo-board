import { useNavigate } from "@tanstack/react-router";
import { T, useLocale } from "gt-react";
import { type ReactNode } from "react";

import { useProject } from "~/state/entities";
import { scopeProjectRef } from "@yunoo/client-runtime/environment";
import { ProjectFavicon } from "../ProjectFavicon";
import { type BotThread } from "@yunoo/client-runtime/state/botStatus";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { splitBotTasks } from "./botProfile.logic";
const CARD_CLASS = "divide-y divide-border overflow-hidden rounded-xl border bg-card";
const ROW_CLASS = "flex min-w-0 items-center justify-between gap-4 px-4 py-3 text-sm";

function useShortDate() {
  const locale = useLocale();
  return (iso: string) => {
    const date = new Date(iso);
    return Number.isNaN(date.getTime())
      ? ""
      : date.toLocaleDateString(locale, { month: "short", day: "numeric" });
  };
}

function TaskRow({ thread }: { readonly thread: BotThread }) {
  const navigate = useNavigate();
  const shortDate = useShortDate();
  const project = useProject(scopeProjectRef(thread.environmentId, thread.projectId));
  return (
    <li>
      <button
        type="button"
        className={`${ROW_CLASS} w-full cursor-pointer text-left hover:bg-accent/50 focus-visible:bg-accent/50 focus-visible:outline-none`}
        onClick={() =>
          void navigate({
            to: "/$environmentId/$threadId",
            params: { environmentId: thread.environmentId, threadId: thread.id },
          })
        }
      >
        <span className="min-w-0 truncate font-medium">{thread.title}</span>
        <span className="flex shrink-0 items-center gap-3 text-xs text-muted-foreground">
          {/* A thread with no project says nothing here: no "No project". */}
          {project === null || project.isScratch ? null : (
            <span className="flex min-w-0 items-center gap-1.5">
              <span aria-hidden className="flex shrink-0">
                <ProjectFavicon project={project} className="size-3.5 shrink-0" />
              </span>
              <span className="truncate">{project.title}</span>
            </span>
          )}
          <span>{shortDate(thread.updatedAt)}</span>
        </span>
      </button>
    </li>
  );
}

function TaskGroup({
  title,
  threads,
}: {
  readonly title: ReactNode;
  readonly threads: ReadonlyArray<BotThread>;
}) {
  if (threads.length === 0) return null;
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-sm font-medium text-muted-foreground">{title}</h2>
      <ul className={CARD_CLASS}>
        {threads.map((thread) => (
          <TaskRow key={thread.id} thread={thread} />
        ))}
      </ul>
    </section>
  );
}

export function TasksTab({ threads }: { readonly threads: ReadonlyArray<BotThread> }) {
  const { inProgress, done } = splitBotTasks(threads);
  if (threads.length === 0) {
    return (
      <Empty size="compact">
        <EmptyHeader>
          <EmptyTitle>
            <T>No tasks yet</T>
          </EmptyTitle>
          <EmptyDescription>
            <T>Tasks this bot works on appear here.</T>
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }
  return (
    <div className="flex flex-col gap-6">
      <TaskGroup title={<T>In progress</T>} threads={inProgress} />
      <TaskGroup title={<T>Done</T>} threads={done} />
    </div>
  );
}
