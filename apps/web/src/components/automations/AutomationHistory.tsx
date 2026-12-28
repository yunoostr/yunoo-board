import { linkOptions } from "@tanstack/react-router";
import { AutomationId, AutomationNotFoundError, type EnvironmentId } from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import * as Schema from "effect/Schema";

import { automationEnvironment } from "~/state/automations";
import { eventTone, useEventLine, useRunLine } from "./automationRunText";
import { HistoryPages, HistoryPanel } from "./HistoryPages";

interface HistoryProps {
  readonly environmentId: EnvironmentId;
  readonly automationId: string;
  /** The run on screen, marked in the list. */
  readonly current?: string | undefined;
}

const isDeleted = Schema.is(AutomationNotFoundError);

/** Each time an automation started, or did not and why, latest first. */
export function AutomationHistory(props: HistoryProps & { readonly onClose: () => void }) {
  const gt = useGT();
  const eventLine = useEventLine();
  const { environmentId, automationId } = props;
  const runLine = useRunLine(environmentId);
  return (
    <HistoryPanel onClose={props.onClose}>
      <HistoryPages
        key={`${environmentId}:${automationId}`}
        pageOf={({ before, until }) =>
          automationEnvironment.history({
            environmentId,
            input: {
              id: AutomationId.make(automationId),
              ...(before === undefined ? {} : { before }),
              ...(until === undefined ? {} : { until }),
            },
          })
        }
        resultOf={(result) => result}
        lineOf={(entry) =>
          entry.kind === "event"
            ? { tone: eventTone(entry.event), text: eventLine(entry.event) }
            : {
                ...runLine(entry),
                isCurrent: entry.runId === props.current,
                link: linkOptions({
                  to: "/automations/$environmentId/$automationId/runs/$runId",
                  params: { environmentId, automationId, runId: entry.runId },
                }),
              }
        }
        goneText={(failure) => (isDeleted(failure) ? gt`This automation was deleted.` : null)}
        empty={<T>It has not started yet. Each time it does, it shows here with what it did.</T>}
        endText={({ eventsKept }) =>
          eventsKept === undefined
            ? null
            : gt`Of the starts that did not happen, only the latest ${{ count: eventsKept }} are kept.`
        }
      />
    </HistoryPanel>
  );
}
