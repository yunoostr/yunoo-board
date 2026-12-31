import type { NativeMarkdownTextStyle } from "../../native/SelectableMarkdownText.types";
import type { NewDesignColors } from "../colors";
import { ND_TEXT } from "../metrics";

const HEADING_SIZES = [21, 19, 18, 17, 17, 17];

/** The current text style at the sizes of the new design's bubbles. The colors come with the theme. */
export function chatTextStyle(
  style: NativeMarkdownTextStyle,
  colors: NewDesignColors,
  scale: number,
): NativeMarkdownTextStyle {
  // `reply` is the rhythm of a text on the page, roomier than one in a bubble.
  const { reply: _reply, ...bubble } = style;
  return {
    ...bubble,
    quoteMarkerColor: colors["--color-nd-fill"],
    fontSize: Math.round(ND_TEXT.body.size * scale),
    lineHeight: Math.round(ND_TEXT.body.line * scale),
    headingFontSizes: HEADING_SIZES.map((size) => Math.round(size * scale)),
  };
}

/** The two texts of a row of `ChatPairs`: what it is about, and what is said of it. */
export function chatPairTextStyles(
  style: NativeMarkdownTextStyle,
  colors: NewDesignColors,
  mediumFontFamily: string,
) {
  const secondary = ND_TEXT.secondary.size / ND_TEXT.body.size;
  return {
    term: { ...style, fontFamily: mediumFontFamily },
    detail: {
      ...style,
      color: colors["--color-nd-muted"],
      badgeColor: style.color,
      fontSize: Math.round(style.fontSize * secondary),
      lineHeight: Math.round(style.fontSize * secondary * (4 / 3)),
    },
  };
}
