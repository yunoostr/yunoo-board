import { T } from "gt-react";
import { Link } from "@tanstack/react-router";
import type { EnvironmentId } from "@yunoo/contracts";
import { openCommandPalette } from "../commandPaletteBus";
import { useComposerDraftStore } from "../composerDraftStore";
import { useHandleNewThread } from "../hooks/useHandleNewThread";
import { useEnvironmentBots } from "../state/bots";
import { useProjects } from "../state/entities";
import { useEnvironment } from "../state/environments";
import {
  type EnvironmentBot,
  hasSeveralEnvironments,
  resolveBotLaunchProject,
} from "./bots/botAddress.logic";
import { BotFace } from "./bots/BotFace";
import { BrandMark } from "./bots/BrandMark";
import { SidebarInset } from "./ui/sidebar";
import { isElectron } from "../env";
import { WorkspacePageHeader } from "./WorkspacePageHeader";

/** The environment's name as plain text: the chip takes focus, and this sits inside a button. */
function EnvironmentName(props: { readonly environmentId: EnvironmentId }) {
  const environment = useEnvironment(props.environmentId);
  return <span className="text-muted-foreground">{environment?.label}</span>;
}

export function NoActiveThreadState() {
  const { defaultProjectRef, handleNewThread } = useHandleNewThread();
  const { entries, loaded } = useEnvironmentBots();
  const projects = useProjects();
  const showEnvironment = hasSeveralEnvironments(entries);
  // A bot's task starts in a project of the bot's environment, wherever the default project is.
  const start = async (entry: EnvironmentBot | null) => {
    const projectRef =
      entry === null
        ? defaultProjectRef
        : resolveBotLaunchProject({ entry, projects, defaultProjectRef });
    if (!projectRef) {
      return openCommandPalette({
        open: "new-thread-in",
        ...(entry
          ? { botLaunch: { environmentId: entry.environmentId, botId: entry.bot.id } }
          : {}),
      });
    }
    const started = await handleNewThread(projectRef);
    if (started) {
      useComposerDraftStore
        .getState()
        .setDraftThreadContext(started.draftId, { botId: entry?.bot.id ?? null });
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
              {entries.map((entry) => (
                <button
                  key={`${entry.environmentId}:${entry.bot.id}`}
                  type="button"
                  className="flex items-center gap-1.5 rounded-full border border-border py-1 pr-3 pl-1.5 text-sm text-foreground outline-hidden ring-ring hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset"
                  onClick={() => void start(entry)}
                >
                  <BotFace environmentId={entry.environmentId} bot={entry.bot} size={20} />
                  {entry.bot.name}
                  {showEnvironment ? <EnvironmentName environmentId={entry.environmentId} /> : null}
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
