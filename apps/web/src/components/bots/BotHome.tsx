import { useAtomValue } from "@effect/atom-react";
import { botHomeThread } from "@yunoo/client-runtime/state/botStatus";
import { Navigate, useNavigate } from "@tanstack/react-router";
import type { BotId, EnvironmentId } from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import { useEffect, useRef } from "react";

import {
  composerDraftHasUserContent,
  type DraftId,
  useComposerDraftStore,
} from "~/composerDraftStore";
import { isElectron } from "~/env";
import { useStartBotThread } from "~/hooks/useStartBotThread";
import { useEnvironmentBots } from "~/state/bots";
import { useVisibleThreadShells } from "~/state/entities";
import { useEnvironment } from "~/state/environments";
import { environmentUnreachableAtom } from "~/state/presentation";
import { useEnvironmentShellStatus } from "~/state/shell";
import { isThreadRouteSnapshotAuthoritative } from "~/threadRoutes";
import { Button } from "../ui/button";
import { SidebarInset } from "../ui/sidebar";
import { Spinner } from "../ui/spinner";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
  WorkspaceBreadcrumbText,
} from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { StillBotAvatar } from "./BotAvatar";
import { type EnvironmentBot, findEnvironmentBot } from "./botAddress.logic";

/** The bot's latest draft that holds something you have not sent, or null. */
function useUnsentBotDraft(environmentId: EnvironmentId | null, botId: BotId | null) {
  return useComposerDraftStore((store) => {
    let latest: { readonly id: DraftId; readonly createdAt: string } | null = null;
    for (const [id, draft] of Object.entries(store.draftThreadsByThreadKey)) {
      if (
        draft.environmentId !== environmentId ||
        draft.botId !== botId ||
        draft.promotedTo != null ||
        !composerDraftHasUserContent(store.draftsByThreadKey[id])
      ) {
        continue;
      }
      if (latest === null || draft.createdAt.localeCompare(latest.createdAt) > 0) {
        latest = { id: id as DraftId, createdAt: draft.createdAt };
      }
    }
    return latest?.id ?? null;
  });
}

/** The bot's page while its chat cannot be known yet: its name, Settings, and why it waits. */
function BotHomeWaiting(props: { readonly entry: EnvironmentBot; readonly unreachable: boolean }) {
  const gt = useGT();
  const navigate = useNavigate();
  const { environmentId, bot } = props.entry;
  const environment = useEnvironment(environmentId);
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron} className="relative bg-background">
          <div className="flex min-w-0 flex-1 items-center gap-2 pr-24 sm:gap-3">
            <WorkspaceBreadcrumb ariaLabel={gt`Bot breadcrumb`} className="flex-1">
              <WorkspaceBreadcrumbItem>
                <T>Bots</T>
              </WorkspaceBreadcrumbItem>
              <WorkspaceBreadcrumbSeparator>
                <WorkspaceBreadcrumbText>/</WorkspaceBreadcrumbText>
              </WorkspaceBreadcrumbSeparator>
              <WorkspaceBreadcrumbItem current>
                <span className="inline-flex min-w-0 items-center gap-2">
                  <StillBotAvatar environmentId={environmentId} bot={bot} size={16} />
                  <WorkspaceBreadcrumbText>{bot.name}</WorkspaceBreadcrumbText>
                </span>
              </WorkspaceBreadcrumbItem>
            </WorkspaceBreadcrumb>
            <Button
              variant="outline"
              size="compact"
              onClick={() =>
                void navigate({
                  to: "/bots/$environmentId/$botId/profile",
                  params: { environmentId, botId: bot.id },
                })
              }
            >
              {gt({ context: "button, opens the bot's profile and settings" })`Settings`}
            </Button>
          </div>
        </WorkspacePageHeader>
        <div className="flex flex-1 items-center justify-center p-8 text-center text-sm text-muted-foreground">
          {props.unreachable ? (
            gt`${{ label: environment?.label ?? environmentId }} is disconnected. ${{ name: bot.name }}'s chat opens once it is back.`
          ) : (
            <Spinner size="lg" tone="muted" />
          )}
        </div>
      </div>
    </SidebarInset>
  );
}

/**
 * A bot's page is its chat: the latest thread you started with it, else its draft that holds
 * unsent text, else a new draft with it. A bot this app cannot find goes to its profile, which
 * says why. Until its environment is in sync, the page shows the bot and waits.
 */
export function BotHome(props: { readonly environmentId: string; readonly botId: string }) {
  const { entries, loaded } = useEnvironmentBots();
  const found = findEnvironmentBot(entries, props.environmentId, props.botId);
  const environmentId = found?.environmentId ?? null;
  const shells = useVisibleThreadShells();
  const live = isThreadRouteSnapshotAuthoritative(useEnvironmentShellStatus(environmentId));
  const unreachable = useAtomValue(environmentUnreachableAtom(environmentId));
  const home =
    found === undefined ? null : botHomeThread(shells, found.environmentId, found.bot.id);
  const draftId = useUnsentBotDraft(environmentId, found?.bot.id ?? null);
  const { start, ready } = useStartBotThread();
  // The bot a new thread was opened for, so each bot gets one even when the page stays mounted.
  const startedForRef = useRef<string | null>(null);
  const startNew = found !== undefined && home === null && draftId === null && live && ready;
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- opens the new thread once the bot and its threads are known; the draft route then replaces this one
  useEffect(() => {
    const botKey = found === undefined ? null : `${found.environmentId}:${found.bot.id}`;
    if (!startNew || botKey === null || startedForRef.current === botKey) return;
    startedForRef.current = botKey;
    void start(found, { replace: true });
  }, [found, start, startNew]);
  if (home !== null) {
    return (
      <Navigate
        to="/$environmentId/$threadId"
        params={{ environmentId: home.environmentId, threadId: home.id }}
        replace
      />
    );
  }
  if (draftId !== null) {
    return <Navigate to="/draft/$draftId" params={{ draftId }} replace />;
  }
  if (found === undefined) {
    return loaded ? (
      <Navigate
        to="/bots/$environmentId/$botId/profile"
        params={{ environmentId: props.environmentId, botId: props.botId }}
        replace
      />
    ) : (
      <SidebarInset className="h-dvh" />
    );
  }
  return <BotHomeWaiting entry={found} unreachable={unreachable} />;
}
