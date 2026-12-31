import type { AutomationInboxItem, BotId, EnvironmentId } from "@yunoo/contracts";
import type { ReactNode } from "react";
import { View } from "react-native";

import { BotFace } from "../../components/BotFace";
import { AutomationIcon } from "../../features/automations/AutomationIcon";
import { CodeIcon } from "../../features/automations/CodeWorkflowRows";
import { useNamedBot } from "../../features/inbox/AutomationAnswersAhead";
import { InboxFaces } from "../../features/inbox/InboxRow";
import { cn } from "../../lib/cn";
import { useBot } from "../../state/bot-directory";
import type { InboxEntry } from "./useInboxEntries";

/** Stands where a bot's face would, for what no bot asks. */
export function IconTile(props: {
  readonly size: number;
  /** Another background than the soft fill. */
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const { size } = props;
  return (
    <View
      className={cn("items-center justify-center", props.className ?? "bg-nd-bubble")}
      style={{ width: size, height: size, borderRadius: size * 0.3 }}
    >
      {props.children}
    </View>
  );
}

const serviceOf = (item: AutomationInboxItem) =>
  item.kind === "failure"
    ? item.service
    : item.kind === "runFailed"
      ? item.failure.service
      : undefined;

function AutomationFace(props: {
  readonly entry: Extract<InboxEntry, { readonly source: "automation" }>;
  readonly decided: boolean;
  readonly size: number;
}) {
  const { item, environmentId } = props.entry;
  const asker = useNamedBot(environmentId, item.kind === "approval" ? item.bot : undefined);
  return asker === null ? (
    <IconTile size={props.size}>
      <AutomationIcon trigger={null} service={serviceOf(item)} />
    </IconTile>
  ) : (
    <BotFace
      environmentId={asker.environmentId}
      bot={asker.bot}
      mood={props.decided ? "idle" : "waiting"}
      size={props.size}
      smallBadge
    />
  );
}

/** A bot once its question is settled: nothing of it is marked as waiting or done. */
function RestingBot(props: {
  readonly environmentId: EnvironmentId;
  readonly botId: BotId;
  readonly size: number;
}) {
  const { environmentId, size } = props;
  const entry = useBot(environmentId, props.botId);
  return entry === null ? (
    <View className="rounded-full bg-nd-bubble" style={{ width: size, height: size }} />
  ) : (
    <BotFace environmentId={environmentId} bot={entry.bot} mood="idle" size={size} smallBadge />
  );
}

/** Who asks: a bot's face, or the icon of the automation or the workflow. The row says its name. */
export function InboxFace(props: {
  readonly entry: InboxEntry;
  readonly decided: boolean;
  readonly size: number;
}) {
  const { entry, decided, size } = props;
  return (
    <View
      className="shrink-0"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {entry.source === "thread" && decided && entry.item.botId !== null ? (
        <RestingBot environmentId={entry.environmentId} botId={entry.item.botId} size={size} />
      ) : entry.source === "thread" ? (
        <InboxFaces
          environmentId={entry.environmentId}
          item={entry.item}
          done={decided}
          size={size}
          smallBadge
        />
      ) : entry.source === "automation" ? (
        <AutomationFace entry={entry} decided={decided} size={size} />
      ) : (
        <IconTile size={size}>
          <CodeIcon />
        </IconTile>
      )}
    </View>
  );
}
