import { useAtomValue } from "@effect/atom-react";
import { Navigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { useEnvironmentBots } from "~/state/bots";
import { primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { legacyBotTarget } from "./botAddress.logic";
import type { BotProfileTab } from "./botProfile.logic";

/** How long an address from before environments waits for the primary environment's bots. */
const PRIMARY_WAIT_MS = 5000;

/** Sends `/bots/<botId>` (or `/settings/bots/<botId>`) to the bot with its environment in the address. */
export function LegacyBotRedirect(props: {
  readonly botId: string;
  readonly settings?: boolean;
  readonly tab?: BotProfileTab | undefined;
}) {
  const { entries, loaded, answered } = useEnvironmentBots();
  const primaryEnvironmentId = useAtomValue(primaryEnvironmentIdAtom);
  const [gaveUp, setGaveUp] = useState(false);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a timer that ends the wait for an environment that never answers
  useEffect(() => {
    const timer = setTimeout(() => setGaveUp(true), PRIMARY_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);
  const target = legacyBotTarget({
    entries,
    loaded,
    answered,
    primaryEnvironmentId,
    botId: props.botId,
    gaveUp,
  });
  if (target.kind === "waiting") return null;
  if (target.kind === "none")
    return <Navigate to={props.settings ? "/settings/bots" : "/bots"} replace />;
  const params = { environmentId: target.entry.environmentId, botId: props.botId };
  return props.settings ? (
    <Navigate to="/settings/bots/$environmentId/$botId" params={params} replace />
  ) : (
    <Navigate
      to="/bots/$environmentId/$botId/profile"
      params={params}
      search={props.tab === undefined ? {} : { tab: props.tab }}
      replace
    />
  );
}
