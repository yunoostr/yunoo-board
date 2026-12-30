import { useGT } from "gt-react-native";
import { View } from "react-native";

import { ChatSheet } from "../chat/ChatSheet";
import { useCloseChatSheet } from "../chat/chatContext";
import { ND } from "../metrics";
import { QuietButton } from "./AnswerButton";
import { ApprovalBubble } from "./ApprovalBubble";
import type { ApprovalRequest } from "./approvalRequest";
import { usePageReading } from "./usePageReading";

/** A request alone on its page, for when the conversation cannot show it down to its end. */
export function WholeRequest(props: {
  readonly request: ApprovalRequest;
  readonly read: boolean;
  readonly onRead: () => void;
  readonly onClosed: () => void;
}) {
  const reading = usePageReading(props.onRead);
  return (
    <ChatSheet onClosed={props.onClosed} scroll={reading.scroll}>
      <View style={{ paddingHorizontal: ND.bubbleGutter }}>
        <ApprovalBubble
          request={props.request}
          onLayout={reading.onTextLayout}
          onDrawing={reading.onDrawing}
        />
      </View>
      <PageFoot read={props.read} onReadOn={reading.readOn} />
    </ChatSheet>
  );
}

/** Whoever went too fast to the end is taken back to what was not on screen. */
function PageFoot(props: { readonly read: boolean; readonly onReadOn: () => void }) {
  const gt = useGT();
  const close = useCloseChatSheet();
  return props.read ? (
    <QuietButton label={gt`Close`} disabled={false} onPress={() => close()} />
  ) : (
    <QuietButton label={gt`Read on`} disabled={false} onPress={props.onReadOn} />
  );
}
