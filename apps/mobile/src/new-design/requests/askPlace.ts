/** Where the row of a card stands in the list, in points from the top of its viewport. */
export interface RowPlace {
  readonly top: number;
  /** Null until it was drawn. */
  readonly height: number | null;
  readonly viewport: number;
}

export type AskSide = "above" | "below";

/** How much of a card must show to count as seen. */
const SEEN = 48;
/** The room a row keeps under its card. */
const ROW_GAP = 14;

/** On which side of the screen a card is out of sight; null for one that shows. */
export function askSide(
  { top, height, viewport }: RowPlace,
  covered: { readonly top: number; readonly bottom: number },
): AskSide | null {
  const needed = Math.min(SEEN, height ?? SEEN);
  if (top + (height ?? SEEN) - covered.top < needed) return "above";
  return viewport - covered.bottom - top < needed ? "below" : null;
}

/**
 * How far to scroll so that the card one writes in stands whole between the header and the keyboard.
 * One that does not fit there shows its field, and as much of the question as there is room for over
 * it. A card that already stands there does not move.
 */
export function revealBy(
  { top, height, viewport }: RowPlace,
  covered: {
    readonly top: number;
    readonly bottom: number;
    /** Where the field ends, from the top of the row; null until it is known. */
    readonly fieldBottom: number | null;
  },
): number {
  if (height === null) return 0;
  const room = viewport - covered.bottom - covered.top;
  const card = height - ROW_GAP;
  const fits = card <= room;
  const bottom = top + (fits ? card : Math.min(card, covered.fieldBottom ?? card));
  const below = bottom - (viewport - covered.bottom);
  if (below > 0) return below;
  if (fits) return Math.min(0, top - covered.top);
  // Too tall: no room is left empty under the field.
  return below;
}
