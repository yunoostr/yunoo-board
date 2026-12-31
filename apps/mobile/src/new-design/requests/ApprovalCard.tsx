import type { ShownBot } from "@yunoo/client-runtime/state/shown-bots";
import type { EnvironmentId, InboxApprovalItem } from "@yunoo/contracts";
import { T, useGT, Var } from "gt-react-native";
import { ScrollView, View } from "react-native";

import { AppText } from "../../components/ui/AppText";
import { NdText } from "../NdText";
import {
  BotName,
  CardLine,
  type CardHeadRef,
  ConversationCard,
  OpenTaskButton,
  useTitleInset,
} from "./ConversationCard";
import { useApprovalWords } from "./useApprovalWords";

const MAX_COMMAND_HEIGHT = 180;

/**
 * A bot this conversation waits for asks for an approval. It is never given from here: its task
 * shows all that would be done.
 */
export function ApprovalCard(props: {
  readonly item: InboxApprovalItem;
  readonly environmentId: EnvironmentId;
  readonly bot: ShownBot | null;
  readonly name: string;
  readonly time: string;
  readonly headRef: CardHeadRef;
  readonly onOpenTask: () => void;
}) {
  const { bot, item, name } = props;
  const gt = useGT();
  const words = useApprovalWords(item.requestKind, name);
  const inset = useTitleInset(bot !== null);
  return (
    <ConversationCard
      bot={bot}
      environmentId={props.environmentId}
      headRef={props.headRef}
      who={
        <T>
          <Var>
            <BotName>{name}</BotName>
          </Var>{" "}
          asks for an approval
        </T>
      }
      spoken={gt`${{ name }} asks for an approval`}
      time={props.time}
      title={<NdText weight="semibold">{item.reason ?? words.title}</NdText>}
      detail={
        item.detailPending === true ? (
          <NdText size="secondary" className="text-nd-muted">
            {gt`The text of this request has not arrived yet.`}
          </NdText>
        ) : item.command === null ? null : (
          <ScrollView
            className="grow-0"
            style={{ maxHeight: MAX_COMMAND_HEIGHT }}
            nestedScrollEnabled
            alwaysBounceVertical={false}
          >
            <AppText selectable className="font-mono text-sm text-nd-muted">
              {item.command}
            </AppText>
          </ScrollView>
        )
      }
    >
      <CardLine inset={inset}>
        <View className="gap-1.5">
          <NdText size="secondary" className="text-nd-muted">
            {gt`It is given in the task, where you see all that will be done.`}
          </NdText>
          <OpenTaskButton name={name} onPress={props.onOpenTask} />
        </View>
      </CardLine>
    </ConversationCard>
  );
}
