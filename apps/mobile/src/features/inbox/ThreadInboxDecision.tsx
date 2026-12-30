import { inboxAskText } from "@yunoo/client-runtime/state/inbox";
import { useGT, useMessages } from "gt-react-native";
import type { ReactNode } from "react";
import { View } from "react-native";

import { AppText } from "../../components/ui/AppText";
import { useInboxBotName } from "../../state/inbox";
import type {
  AnsweredInboxDecision,
  useThreadInboxDecision,
} from "../../state/thread-inbox-decision";
import { InboxDecision } from "./InboxDecision";

function AnsweredLine({ answered }: { readonly answered: AnsweredInboxDecision }) {
  const gt = useGT();
  const m = useMessages();
  const botName = useInboxBotName(answered.entry.environmentId);
  const { outcome, text } = answered;
  const answer =
    text ??
    (outcome === "stopped"
      ? gt`Stop`
      : outcome === "denied"
        ? gt`Deny`
        : inboxAskText(answered.entry.item, botName, m).primaryLabel);
  return (
    <AppText className="px-2 text-base text-foreground-muted">
      {answer === null ? gt`You answered.` : gt`You answered: ${{ answer }}`}
    </AppText>
  );
}

/** The decision a thread waits on, at the end of its feed, then the line that says it was answered. */
export function ThreadInboxDecision(props: {
  readonly decision: ReturnType<typeof useThreadInboxDecision>;
  /** What two bots wrote to each other, under the decision that is about it. */
  readonly exchange?: ReactNode;
}) {
  const { block, answered, onSent } = props.decision;
  if (block === null && answered === null) return null;
  return (
    <View className="mt-6 gap-4 border-t border-border pt-6">
      {block === null ? null : (
        <View className="-mx-2">
          <InboxDecision entry={block} layout="row" onSent={onSent} />
          {props.exchange ? <View className="mt-3 px-4">{props.exchange}</View> : null}
        </View>
      )}
      {answered === null ? null : <AnsweredLine answered={answered} />}
    </View>
  );
}
