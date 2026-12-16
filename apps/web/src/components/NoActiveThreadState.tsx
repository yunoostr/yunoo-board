import { T } from "gt-react";
import { Link } from "@tanstack/react-router";
import type { BotId, EnvironmentId } from "@yunoo/contracts";
import { openCommandPalette } from "../commandPaletteBus";
import { useComposerDraftStore } from "../composerDraftStore";
import { useHandleNewThread } from "../hooks/useHandleNewThread";
import { useEnvironmentBots } from "../state/bots";
import { BotFace } from "./bots/BotFace";
import { BrandMark } from "./bots/BrandMark";
import { SidebarInset } from "./ui/sidebar";
import { isElectron } from "../env";
import { WorkspacePageHeader } from "./WorkspacePageHeader";

export function NoActiveThreadState() {
  const { defaultProjectRef, handleNewThread } = useHandleNewThread();
  const { entries, loaded } = useEnvironmentBots();
  // Until the composer reads the bots of the thread's environment, a thread of another one would
  // not find the bot it was given: offer only the default project's own.
  const offered = defaultProjectRef
    ? entries.filter((entry) => entry.environmentId === defaultProjectRef.environmentId)
    : entries;
  const start = async (bot: { environmentId: EnvironmentId; id: BotId } | null) => {
    if (!defaultProjectRef) return openCommandPalette({ open: "new-thread-in" });
    const started = await handleNewThread(defaultProjectRef);
    if (started) {
      useComposerDraftStore
        .getState()
        .setDraftThreadContext(started.draftId, { botId: bot?.id ?? null });
    }
  };
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden bg-background">
        <WorkspacePageHeader electron={isElectron} className="border-b border-border">
          {isElectron ? (
            <span className="text-xs text-muted-foreground/50">
              <T>No active thread</T>
            </span>
          ) : (
            <div className="flex items-center gap-2">
              <span className="text-sm font-medium text-foreground md:text-muted-foreground/60">
                <T>No active thread</T>
              </span>
            </div>
          )}
        </WorkspacePageHeader>

        <div className="flex flex-1 flex-col items-center justify-center px-8 py-12 text-center">
          <BrandMark size={76} />
          <h1 className="mt-6 text-2xl font-semibold tracking-tight text-foreground">
            <T>What are we working on today?</T>
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            <T>Pick a thread, or hand a task to a bot.</T>
          </p>
          <div className="mt-8 w-full max-w-lg rounded-2xl border border-border bg-card p-4 text-left shadow-xs">
            <button
              type="button"
              className="w-full rounded-md text-left text-base text-muted-foreground outline-hidden ring-ring focus-visible:ring-2 focus-visible:ring-inset"
              onClick={() => void start(null)}
            >
              <T>Ask your team something…</T>
            </button>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              {offered.map(({ environmentId, bot }) => (
                <button
                  key={`${environmentId}:${bot.id}`}
                  type="button"
                  className="flex items-center gap-1.5 rounded-full border border-border py-1 pr-3 pl-1.5 text-sm text-foreground outline-hidden ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset"
                  onClick={() => void start({ environmentId, id: bot.id })}
                >
                  <BotFace environmentId={environmentId} bot={bot} size={20} />
                  {bot.name}
                </button>
              ))}
              {loaded && entries.length === 0 ? (
                <Link to="/bots/new" className="text-sm text-foreground underline">
                  <T>Create a bot</T>
                </Link>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </SidebarInset>
  );
}
