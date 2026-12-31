import { type ReactNode, use } from "react";

import { MarkdownImageAvailableWidthContext } from "../../features/threads/ThreadMarkdownImage";

/** The room a card's edge and right side take from its text. */
const SIDE = 18;

/** Tells the text of a question how wide it is, so its badges and pictures fit in a line. */
export function AskTextWidth(props: { readonly inset: number; readonly children: ReactNode }) {
  const width = use(MarkdownImageAvailableWidthContext);
  return (
    <MarkdownImageAvailableWidthContext value={Math.max(0, width - props.inset - SIDE)}>
      {props.children}
    </MarkdownImageAvailableWidthContext>
  );
}
