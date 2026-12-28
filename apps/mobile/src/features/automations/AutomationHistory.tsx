import { useNavigation } from "@react-navigation/native";
import { type AutomationId, AutomationNotFoundError, type EnvironmentId } from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react-native";

import { automationEnvironment } from "../../state/automations";
import { eventTone, useEventLine, useRunLine } from "./automationRunText";
import { HistoryPages } from "./HistoryPages";

const isDeleted = Schema.is(AutomationNotFoundError);

/** Each time an automation started, or did not and why, latest first. */
export function AutomationHistory(props: {
  readonly environmentId: EnvironmentId;
  readonly automationId: AutomationId;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const eventLine = useEventLine();
  const { automationId, environmentId } = props;
  const runLine = useRunLine(environmentId);
  return (
    <HistoryPages
      pageOf={({ before, until }) =>
        automationEnvironment.history({
          environmentId,
          input: {
            id: automationId,
            ...(before === undefined ? {} : { before }),
            ...(until === undefined ? {} : { until }),
          },
        })
      }
      resultOf={(result) => result}
      lineOf={(entry) =>
        entry.kind === "event"
          ? { tone: eventTone(entry.event), text: eventLine(entry.event), onOpen: null }
          : {
              ...runLine(entry),
              onOpen: () =>
                navigation.navigate("AutomationRun", {
                  environmentId,
                  automationId,
                  runId: entry.runId,
                }),
            }
      }
      goneText={(failure) => (isDeleted(failure) ? gt`This automation was deleted.` : null)}
      endText={({ eventsKept }) =>
        eventsKept === undefined
          ? null
          : gt`Of the starts that did not happen, only the latest ${{ count: eventsKept }} are kept.`
      }
    />
  );
}
