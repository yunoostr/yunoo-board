import { useGT } from "gt-react-native";
import { View } from "react-native";

import { Toast } from "../../components/ui/Toast";
import { ND } from "../metrics";
import { dismissSpaceNotice, useSpaceNotice } from "./space-notice";

/** What a change to the spaces did, with its undo, at the foot of the page that made it. */
export function SpaceNoticeSlot(props: { readonly visible: boolean }) {
  const gt = useGT();
  const notice = useSpaceNotice();
  if (!props.visible || notice === null) return null;
  const { undo } = notice;
  return (
    <View
      // One per notice: the next must not take over the swipe of the one before.
      key={notice.message}
      collapsable={false}
      pointerEvents="box-none"
      className="absolute z-[100]"
      style={{ left: ND.bubbleGutter, right: ND.bubbleGutter, bottom: 10 }}
    >
      <Toast
        message={notice.message}
        {...(notice.description === undefined ? {} : { description: notice.description })}
        {...(undo === undefined
          ? {}
          : {
              action: {
                label: gt({ context: "button, takes back the move that was just made" })`Undo`,
                onPress: () => {
                  dismissSpaceNotice(notice);
                  undo();
                },
              },
            })}
        dismissMode="swipe"
        onDismiss={() => dismissSpaceNotice(notice)}
      />
    </View>
  );
}
