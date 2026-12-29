/** Sizes and gaps, in points, that set an agent's reply on a phone. */
export interface MobileReplyTypography {
  readonly lineHeight: number;
  /** Font sizes of h1 to h6. */
  readonly headingSizes: ReadonlyArray<number>;
  readonly inlineCodeSize: number;
  readonly paragraphGap: number;
  /** Between a section and the heading of the next one. */
  readonly sectionGap: number;
  /** Between a heading and its text. */
  readonly headingGap: number;
  /** Added to the paragraph's own gap above a table, a code block or a picture. */
  readonly blockGapAbove: number;
  readonly listItemGap: number;
  readonly mediaRadius: number;
}

/** The web chat's reply rhythm (`.chat-reply` in apps/web/src/index.css) at `fontSize`. */
export function mobileReplyTypography(fontSize: number): MobileReplyTypography {
  const em = (value: number) => Math.round(value * fontSize);
  return {
    // Shorter than web's 1.65: a phone's lines are half as long.
    lineHeight: em(1.55),
    headingSizes: [em(1.4), em(1.25), em(1.125), fontSize, fontSize, fontSize],
    inlineCodeSize: fontSize * 0.86,
    paragraphGap: em(0.8),
    sectionGap: em(1.75),
    headingGap: em(0.45),
    blockGapAbove: em(1.15) - em(0.8),
    listItemGap: em(0.4),
    mediaRadius: 12,
  };
}

const LEADING_HEADING = /^\s{0,3}#{1,6}\s/;

/**
 * The gap the native renderer leaves above a reply that opens with a heading. It draws the
 * heading's top margin even there, so the caller pulls the text up by this much.
 */
export function leadingHeadingGap(markdown: string, headingMarginTop: number): number {
  return LEADING_HEADING.test(markdown.slice(0, 64).trimStart()) ? headingMarginTop : 0;
}
