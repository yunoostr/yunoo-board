import { useAtomValue } from "@effect/atom-react";
import { Navigate } from "@tanstack/react-router";

import { useEnvironmentBots } from "~/state/bots";
import { primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { resolveLegacyBot } from "./botAddress.logic";
import type { BotProfileTab } from "./botProfile.logic";

/** Sends `/bots/<botId>` (or `/settings/bots/<botId>`) to the bot with its environment in the address. */
export function LegacyBotRedirect(props: {
  readonly botId: string;
  readonly settings?: boolean;
  readonly tab?: BotProfileTab | undefined;
}) {
  const { entries, loaded } = useEnvironmentBots();
  const primaryEnvironmentId = useAtomValue(primaryEnvironmentIdAtom);
  if (!loaded) return null;
  const target = resolveLegacyBot(entries, primaryEnvironmentId, props.botId);
  if (target === null) return <Navigate to={props.settings ? "/settings/bots" : "/bots"} replace />;
  const params = { environmentId: target.environmentId, botId: props.botId };
  return props.settings ? (
    <Navigate to="/settings/bots/$environmentId/$botId" params={params} replace />
  ) : (
    <Navigate
      to="/bots/$environmentId/$botId"
      params={params}
      search={props.tab === undefined ? {} : { tab: props.tab }}
      replace
    />
  );
}
