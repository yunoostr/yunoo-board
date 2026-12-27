import type { AutomationInboxItem, EnvironmentId } from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { BotFace } from "../../components/BotFace";
import { AutomationIcon } from "../automations/AutomationIcon";
import { useFailureText } from "../automations/automationRunText";
import { useNamedBot } from "./AutomationAnswersAhead";
import { useItemTitle, useOriginText, useOutcomeText } from "./automationRequestText";
import { InboxRowLayout } from "./InboxRow";
import { askedIn } from "./questionBlocks";

const FACE_SIZE = 36;

/** Who asks: the bot that worked before, else the service that failed, else the automation. */
export function RequestFace(props: {
  readonly environmentId: EnvironmentId;
  readonly item: AutomationInboxItem;
  readonly isWaiting: boolean;
  readonly size?: number;
}) {
  const { item, size = FACE_SIZE } = props;
  const asker = useNamedBot(props.environmentId, item.kind === "approval" ? item.bot : undefined);
  const service =
    item.kind === "failure"
      ? item.service
      : item.kind === "runFailed"
        ? item.failure.service
        : undefined;
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {asker === null ? (
        <View
          className="items-center justify-center rounded-lg bg-subtle"
          style={{ width: size, height: size }}
        >
          <AutomationIcon trigger={null} service={service} />
        </View>
      ) : (
        <BotFace
          environmentId={asker.environmentId}
          bot={asker.bot}
          mood={props.isWaiting ? "waiting" : "done"}
          size={size}
        />
      )}
    </View>
  );
}

/** What an automation asks or tells, as a line of the inbox. */
export function AutomationRequestRow(props: {
  readonly environmentId: EnvironmentId;
  readonly item: AutomationInboxItem;
  readonly done: boolean;
  readonly selected: boolean;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const { done, environmentId, item } = props;
  const outcome = useOutcomeText(item);
  const title = useItemTitle({ environmentId, item });
  const originText = useOriginText();
  const stepFailure = useFailureText();
  const asker = useNamedBot(environmentId, item.kind === "approval" ? item.bot : undefined);
  const titleFrom = item.kind === "approval" ? askedIn(item).titleFrom : undefined;
  const origin = titleFrom === undefined ? undefined : originText(titleFrom, true);
  const about =
    item.kind === "failure" || item.about === undefined
      ? item.automationName
      : `${item.automationName} · ${item.about.name}`;
  const excerpt = (() => {
    if (done) return outcome ?? "";
    if (item.kind === "runFailed") {
      return stepFailure.isExplained(item.failure) ? stepFailure.long(item.failure) : "";
    }
    if (item.kind !== "approval") return "";
    return asker === null
      ? gt`The automation waits for your approval to go on.`
      : gt`${{ name: asker.bot.name }} waits for your approval to go on.`;
  })();
  return (
    <InboxRowLayout
      leading={<RequestFace environmentId={environmentId} item={item} isWaiting={!done} />}
      about={about}
      date={done ? (item.doneAt ?? item.createdAt) : item.createdAt}
      title={title}
      origin={origin}
      excerpt={excerpt}
      hasDot={!done}
      selected={props.selected}
      accessibilityLabel={[`${about}: ${title}`, origin, excerpt]
        .filter((text) => text !== undefined && text !== "")
        .join(". ")}
      onPress={props.onPress}
    />
  );
}
