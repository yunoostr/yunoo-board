import IconBolt from "@tabler/icons-react-native/IconBolt";
import IconCircleDot from "@tabler/icons-react-native/IconCircleDot";
import IconClock from "@tabler/icons-react-native/IconClock";
import IconGitPullRequest from "@tabler/icons-react-native/IconGitPullRequest";
import IconPlayerPlay from "@tabler/icons-react-native/IconPlayerPlay";
import IconRepeat from "@tabler/icons-react-native/IconRepeat";
import IconTicket from "@tabler/icons-react-native/IconTicket";
import IconWebhook from "@tabler/icons-react-native/IconWebhook";
import type { Icon } from "@tabler/icons-react-native/types";
import {
  type SourceControlIcon as SourceControlIconArtwork,
  sourceControlClients,
} from "@yunoo/client-runtime/source-control-clients";
import { STANDALONE_TRACKER_NAMES } from "@yunoo/client-runtime/workflows";
import { useResolveClassNames } from "uniwind";

import { SourceControlIcon } from "../projects/SourceControlIcon";

/** The marks of the trackers that are no git host; Linear's in its own violet, as on the web. */
export const TRACKER_ICONS: Readonly<Record<string, SourceControlIconArtwork>> = {
  linear: {
    viewBox: "0 0 100 100",
    paths: [
      {
        fill: "#5e6ad2",
        d: "M1.225 61.523c-.222-.949.908-1.546 1.597-.857l36.512 36.512c.69.69.092 1.82-.857 1.597C20.15 94.612 5.388 79.85 1.225 61.523ZM.002 46.889a.99.99 0 0 0 .29.76l52.062 52.061a.99.99 0 0 0 .76.29c2.765-.169 5.47-.559 8.1-1.152.75-.169 1.014-1.084.47-1.63L2.784 38.32c-.545-.545-1.46-.28-1.63.47A50.229 50.229 0 0 0 .002 46.89ZM4.472 29.34a.99.99 0 0 0 .208 1.104l64.878 64.877a.99.99 0 0 0 1.104.208 50.293 50.293 0 0 0 5.807-3.132.99.99 0 0 0 .154-1.53L9.135 23.38a.99.99 0 0 0-1.53.154 50.29 50.29 0 0 0-3.132 5.807ZM12.293 18.229c-.309-.309-.334-.803-.045-1.13C21.376 6.626 34.637 0 49.45 0 76.869 0 99.1 22.231 99.1 49.65c0 14.813-6.626 28.074-17.099 37.202-.327.29-.821.264-1.13-.045L12.293 18.23Z",
      },
    ],
  },
  jira: {
    viewBox: "0 0 24 24",
    paths: [
      {
        fill: "currentColor",
        d: "M11.571 11.513H0a5.218 5.218 0 0 0 5.232 5.215h2.13v2.057A5.215 5.215 0 0 0 12.575 24V12.518a1.005 1.005 0 0 0-1.005-1.005zm5.723-5.756H5.736a5.215 5.215 0 0 0 5.215 5.214h2.129v2.058a5.218 5.218 0 0 0 5.215 5.214V6.758a1.001 1.001 0 0 0-1.001-1.001zM23.013 0H11.455a5.215 5.215 0 0 0 5.215 5.215h2.129v2.057A5.215 5.215 0 0 0 24 12.483V1.005A1.001 1.001 0 0 0 23.013 0Z",
      },
    ],
  },
};

/** A service's name as people write it; its kind when this version does not know it. */
export const serviceName = (kind: string) =>
  sourceControlClients.find(kind)?.label ?? STANDALONE_TRACKER_NAMES[kind] ?? kind;

/** What did not answer, as its name reads: a repository's own, such as "acme/api", or its service's. */
export const sourceName = (name: string) => (name.includes("/") ? name : serviceName(name));

/** An icon by trigger type; one this version does not know has the automations' own. */
const TRIGGER_ICONS: Readonly<Record<string, Icon>> = {
  time: IconClock,
  scheduledTask: IconClock,
  interval: IconRepeat,
  manual: IconPlayerPlay,
  issueOpened: IconCircleDot,
  issueChanged: IconCircleDot,
  pullRequestOpened: IconGitPullRequest,
  webhook: IconWebhook,
};

/** What starts an automation: the logo of the service it watches, or the kind of trigger. */
export function AutomationIcon(props: {
  readonly trigger: string | null | undefined;
  readonly service?: string | undefined;
}) {
  const { color } = useResolveClassNames("text-foreground");
  if (props.service !== undefined) {
    const artwork = sourceControlClients.find(props.service)?.icon ?? TRACKER_ICONS[props.service];
    return artwork === undefined ? (
      <IconTicket size={22} color={color} />
    ) : (
      <SourceControlIcon icon={artwork} size={20} colorClassName="accent-icon" />
    );
  }
  const Icon = TRIGGER_ICONS[props.trigger ?? ""] ?? IconBolt;
  return <Icon size={22} color={color} />;
}
