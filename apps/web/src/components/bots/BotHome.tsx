import { useAtomValue } from "@effect/atom-react";
import { Navigate, useNavigate, useRouterState } from "@tanstack/react-router";
import type { ThreadId } from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { isElectron } from "~/env";
import { isNewDesign } from "~/hooks/useNewDesign";
import { botEnvironment, useEnvironmentBots } from "~/state/bots";
import { useEnvironment } from "~/state/environments";
import { environmentUnreachableAtom } from "~/state/presentation";
import { useVisibleThreadShells } from "~/state/entities";
import { useEnvironmentShellHasSnapshot, useEnvironmentShellStatus } from "~/state/shell";
import { useAtomCommand } from "~/state/use-atom-command";
import { isThreadRouteSnapshotAuthoritative } from "~/threadRoutes";
import { isOrdinaryProjectOf } from "../new-design/openBot";
import { conversationOfBot } from "../new-design/threadTabs.logic";
import { useSnoozeWakeClock } from "../Sidebar.logic";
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

/** The bot's page while its chat cannot be known yet: its name, Settings, and why it waits. */
function BotHomeWaiting(props: {
  readonly entry: EnvironmentBot;
  readonly unreachable: boolean;
  readonly failed: boolean;
}) {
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
          ) : props.failed ? (
            gt`${{ name: bot.name }}'s chat could not be opened.`
          ) : (
            <Spinner size="lg" tone="muted" />
          )}
        </div>
      </div>
    </SidebarInset>
  );
}

/**
 * A bot's page leads to its main chat, which the server names, and makes again once it is gone. A
 * bot this app cannot find goes to its profile, which says why. A bot opened before its threads
 * were known (`openBot`) waits for them, and leads to the conversation there is.
 */
export function BotHome(props: { readonly environmentId: string; readonly botId: string }) {
  const { entries, loaded } = useEnvironmentBots();
  const found = findEnvironmentBot(entries, props.environmentId, props.botId);
  const environmentId = found?.environmentId ?? null;
  const live = isThreadRouteSnapshotAuthoritative(useEnvironmentShellStatus(environmentId));
  const unreachable = useAtomValue(environmentUnreachableAtom(environmentId));
  const openMainThread = useAtomCommand(botEnvironment.openMainThread);
  // The thread the server answered with. It opens even when it is not among the loaded threads.
  const [opened, setOpened] = useState<{ readonly key: string; readonly id: ThreadId } | null>(
    null,
  );
  const [failedFor, setFailedFor] = useState<string | null>(null);
  const botKey = found === undefined ? null : `${found.environmentId}:${found.bot.id}`;
  const opensBot = useRouterState({
    select: ({ location }) => location.state.opensBot === true && isNewDesign(),
  });
  // The address changes before this page goes away: what it says then is not about this page.
  const settled = useRouterState({
    select: ({ location, resolvedLocation }) => location === resolvedLocation,
  });
  const threadsKnown = useEnvironmentShellHasSnapshot(environmentId);
  const shells = useVisibleThreadShells(opensBot);
  const now = new Date(useSnoozeWakeClock(shells)).toISOString();
  const conversationId =
    opensBot && threadsKnown && found !== undefined
      ? conversationOfBot({
          ...found,
          shells,
          now,
          isOrdinaryProject: isOrdinaryProjectOf(found.environmentId),
        })
      : null;
  // The bot the server was asked for, so each bot is asked once even when the page stays mounted.
  const askedForRef = useRef<string | null>(null);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- asks the server once for the bot's chat, which may make a new one; the thread route then replaces this one
  useEffect(() => {
    if (found === undefined || botKey === null || !live || !settled || conversationId !== null)
      return;
    if (askedForRef.current === botKey) return;
    askedForRef.current = botKey;
    void openMainThread({
      environmentId: found.environmentId,
      input: { id: found.bot.id },
    }).then((result) => {
      if (result._tag === "Success") setOpened({ key: botKey, id: result.value.threadId });
      else setFailedFor(botKey);
    });
  }, [botKey, conversationId, found, live, openMainThread, settled]);
  const threadId = opened !== null && opened.key === botKey ? opened.id : conversationId;
  if (found !== undefined && threadId !== null) {
    return (
      <Navigate
        to="/$environmentId/$threadId"
        params={{ environmentId: found.environmentId, threadId }}
        replace
      />
    );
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
  return <BotHomeWaiting entry={found} unreachable={unreachable} failed={failedFor === botKey} />;
}
