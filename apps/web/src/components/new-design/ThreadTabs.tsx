import type { ComponentProps } from "react";

import { ChatHeader } from "../chat/ChatHeader";

/** The place of a thread's tabs, in the top row above its panel. */
export function ThreadTabs(props: ComponentProps<typeof ChatHeader>) {
  return <ChatHeader {...props} />;
}
