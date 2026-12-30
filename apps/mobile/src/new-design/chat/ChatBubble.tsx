import { type ReactNode, useState } from "react";
import { View } from "react-native";

import { MarkdownImageAvailableWidthContext } from "../../features/threads/ThreadMarkdownImage";
import { cn } from "../../lib/cn";
import { bubbleTextWidth, CHAT } from "./chatMetrics";

/**
 * What a bot says. Its widest size is chosen once: a table or code that arrives while the reply is
 * being written must not wrap again the lines already read.
 */
export function ChatBubble(props: {
  readonly contentWidth: number;
  /** It holds a table or code, which take a definite width. */
  readonly wide: boolean;
  readonly children: ReactNode;
}) {
  const [share] = useState(props.wide ? CHAT.wideShare : CHAT.bubbleShare);
  const width = props.contentWidth * share;
  return (
    <View
      className="self-start bg-nd-bubble"
      style={{
        maxWidth: width,
        ...(props.wide ? { width } : null),
        borderRadius: CHAT.radius,
        paddingHorizontal: CHAT.padding.horizontal,
        paddingTop: CHAT.padding.top,
        paddingBottom: CHAT.padding.bottom,
      }}
    >
      <MarkdownImageAvailableWidthContext value={bubbleTextWidth(props.contentWidth, share)}>
        {props.children}
      </MarkdownImageAvailableWidthContext>
    </View>
  );
}

/** What a message says of itself under its bubble. Takes no room while it has nothing to say. */
export function ChatMessageFooter(props: {
  /** Under one of the person's own messages. */
  readonly own?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <View
      className={cn(
        "flex-row flex-wrap items-center gap-x-2 px-3",
        props.own && "justify-end self-end",
      )}
    >
      {props.children}
    </View>
  );
}
