import { part, plural, useGT } from "gt-react-native";
import { useRef } from "react";
import { View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { useRetryEnvironment } from "../../features/connection/useRetryEnvironment";
import { useRetryFeedback } from "../../features/connection/useRetryFeedback";
import {
  HostPressureDetails,
  type OpenThread,
  type useHostPressureWarning,
} from "../../features/home/HostPressurePill";
import { ND } from "../metrics";
import { NdRow } from "../NdRow";
import { NdSheet } from "../NdSheet";
import type { DiscussionItem } from "./discussions.logic";

/** A machine that does not answer, or several; touching the row tries again. */
export function AwayMachinesRow(props: {
  readonly machines: Extract<DiscussionItem, { type: "away" }>["machines"];
}) {
  const gt = useGT();
  const retry = useRetryEnvironment();
  const { retrying, start } = useRetryFeedback();
  const { machines } = props;
  const count = machines.length;
  const only = count === 1 ? machines[0]! : null;
  const title =
    only === null
      ? gt`${plural(
          { count },
          {
            one: part`${{ count }} environment is disconnected`,
            other: part`${{ count }} environments are disconnected`,
          },
        )}`
      : gt`${{ label: only.label }} is disconnected`;
  return (
    <NdRow
      icon="wifi.slash"
      iconColorClassName="accent-nd-attention"
      title={title}
      subtitle={
        only === null ? gt`Their bots keep their last state.` : gt`Its bots keep their last state.`
      }
      trailing={retrying ? <AppActivityIndicator colorClassName="accent-nd-muted" /> : gt`Retry`}
      disabled={retrying}
      onPress={() => {
        start();
        for (const machine of machines) void retry(machine.environmentId);
      }}
    />
  );
}

export type HostPressureWarning = NonNullable<ReturnType<typeof useHostPressureWarning>>;

/** Which machine is short of something. Touching it says why and what weighs the most. */
export function MachinePressureRow(props: {
  readonly warning: HostPressureWarning;
  readonly onPress: () => void;
}) {
  return (
    <NdRow
      icon="exclamationmark.triangle"
      iconColorClassName="accent-nd-attention"
      title={props.warning.title}
      chevron
      onPress={props.onPress}
    />
  );
}

export function MachinePressureSheet(props: {
  readonly warning: HostPressureWarning;
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onOpenThread: OpenThread;
}) {
  const { warning, onClose } = props;
  const chosen = useRef<Parameters<OpenThread>[0] | null>(null);
  return (
    <NdSheet
      open={props.open}
      onClose={onClose}
      onClosed={() => {
        const thread = chosen.current;
        chosen.current = null;
        if (thread !== null) props.onOpenThread(thread);
      }}
      title={warning.title}
    >
      <View style={{ paddingHorizontal: ND.gutter, paddingBottom: 8 }}>
        <HostPressureDetails
          strained={warning.strained}
          machineName={warning.machineName}
          canHideUntilClear={warning.canHideUntilClear}
          onHide={(choice) => {
            onClose();
            warning.hide(choice);
          }}
          onOpenThread={(thread) => {
            chosen.current = thread;
            onClose();
          }}
        />
      </View>
    </NdSheet>
  );
}
