import type { ThreadDotState } from "@yunoo/client-runtime/state/thread-dot";

import { ThreadDot } from "../components/ThreadDot";
import { ND } from "./metrics";
import { NdRowIcon } from "./NdRow";

/** The state of a thread where a row has its icon. The row says its label to a screen reader. */
export function NdStateIcon(props: { readonly state: ThreadDotState }) {
  return (
    <NdRowIcon>
      <ThreadDot state={props.state} size={ND.stateIcon} />
    </NdRowIcon>
  );
}
