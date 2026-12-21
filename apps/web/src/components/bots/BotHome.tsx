import { botHomeThread } from "@yunoo/client-runtime/state/botStatus";
import { Navigate } from "@tanstack/react-router";
import { useEffect, useRef } from "react";

import { useStartBotThread } from "~/hooks/useStartBotThread";
import { useEnvironmentBots } from "~/state/bots";
import { useVisibleThreadShells } from "~/state/entities";
import { useEnvironmentShellStatus } from "~/state/shell";
import { isThreadRouteSnapshotAuthoritative } from "~/threadRoutes";
import { SidebarInset } from "../ui/sidebar";
import { findEnvironmentBot } from "./botAddress.logic";

/**
 * A bot's page is its chat: the latest thread you started with it, or a new one when it has none.
 * A bot this app cannot find goes to its profile, which says why.
 */
export function BotHome(props: { readonly environmentId: string; readonly botId: string }) {
  const { entries, loaded } = useEnvironmentBots();
  const found = findEnvironmentBot(entries, props.environmentId, props.botId);
  const shells = useVisibleThreadShells();
  const live = isThreadRouteSnapshotAuthoritative(
    useEnvironmentShellStatus(found?.environmentId ?? null),
  );
  const home =
    found === undefined ? null : botHomeThread(shells, found.environmentId, found.bot.id);
  const { start, ready } = useStartBotThread();
  const startedRef = useRef(false);
  const startNew = found !== undefined && home === null && live && ready;
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- opens the new thread once the bot and its threads are known; the draft route then replaces this one
  useEffect(() => {
    if (!startNew || startedRef.current) return;
    startedRef.current = true;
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
  if (loaded && found === undefined) {
    return (
      <Navigate
        to="/bots/$environmentId/$botId/profile"
        params={{ environmentId: props.environmentId, botId: props.botId }}
        replace
      />
    );
  }
  return <SidebarInset className="h-dvh" />;
}
