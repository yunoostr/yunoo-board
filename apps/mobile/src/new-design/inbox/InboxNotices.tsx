import type { EnvironmentId } from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { useEnvironmentPresentation } from "../../state/presentation";
import { ND } from "../metrics";
import { NdText } from "../NdText";
import type { useInboxEntries } from "./useInboxEntries";

type Reason = "offline" | "unanswered" | "unread" | "cut";

function Notice(props: { readonly environmentId: EnvironmentId; readonly reason: Reason }) {
  const gt = useGT();
  const { presentation } = useEnvironmentPresentation(props.environmentId);
  const machine = presentation?.entry.target.label ?? "";
  const text = {
    offline: gt`${{ machine }} is offline. Its items may be out of date.`,
    unanswered: gt`${{ machine }} did not answer.`,
    unread: gt`The workflows written in code on ${{ machine }} could not be read.`,
    cut: gt`Too many runs wait on ${{ machine }} to list them all: the oldest questions of the workflows written in code may be missing here. They show as you answer the others.`,
  }[props.reason];
  return (
    <NdText size="caption" className="text-nd-muted">
      {text}
    </NdText>
  );
}

/** Why something may be missing from the list, or out of date. */
export function InboxNotices(props: {
  readonly inbox: Pick<
    ReturnType<typeof useInboxEntries>,
    "offline" | "unanswered" | "unreadWorkflows" | "cutWorkflows"
  >;
  /** The workflows only ask: what they lack is not said among the decisions. */
  readonly decided?: boolean;
}) {
  const { offline, unanswered, unreadWorkflows, cutWorkflows } = props.inbox;
  const notices: ReadonlyArray<readonly [EnvironmentId, Reason]> = [
    ...offline.map((id) => [id, unanswered.includes(id) ? "unanswered" : "offline"] as const),
    ...(props.decided
      ? []
      : [
          ...unreadWorkflows.map((id) => [id, "unread"] as const),
          ...cutWorkflows.map((id) => [id, "cut"] as const),
        ]),
  ];
  if (notices.length === 0) return null;
  return (
    <View style={{ gap: 4, paddingHorizontal: ND.gutter, paddingTop: 2, paddingBottom: 10 }}>
      {notices.map(([environmentId, reason]) => (
        <Notice key={`${reason}/${environmentId}`} environmentId={environmentId} reason={reason} />
      ))}
    </View>
  );
}
