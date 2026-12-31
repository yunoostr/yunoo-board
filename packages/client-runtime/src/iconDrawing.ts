/** The shapes of an icon, on a 24 by 24 grid. Web and mobile draw the same ones. */
export type IconDrawing = ReadonlyArray<
  readonly [tag: string, attributes: Readonly<Record<string, string | number>>]
>;

const FAMILY_STROKE_WIDTH = "1.5";

/** Heavier than the family's own: at 12 and 14 px, 1.5 fades on a standard-density screen. */
export const ICON_STROKE_WIDTH = 1.75;

/**
 * The family repeats its stroke on every shape, where nothing set on the whole icon could change
 * it. Leaves the shapes only what differs, such as a heavier dot, so they follow the icon.
 */
export function followIconStroke(drawing: IconDrawing): IconDrawing {
  return drawing.map(([tag, { stroke, strokeWidth, strokeLinecap, strokeLinejoin, ...shape }]) => [
    tag,
    {
      ...shape,
      ...(shape.fill !== undefined && stroke === undefined ? { stroke: "none" } : {}),
      ...(strokeWidth !== undefined && strokeWidth !== FAMILY_STROKE_WIDTH ? { strokeWidth } : {}),
      ...(strokeLinecap !== undefined && strokeLinecap !== "round" ? { strokeLinecap } : {}),
      ...(strokeLinejoin !== undefined && strokeLinejoin !== "round" ? { strokeLinejoin } : {}),
    },
  ]);
}

/** The family draws its keyboard square with a cable on top, which reads as a bot. */
export const KEYBOARD_DRAWING: IconDrawing = [
  [
    "path",
    {
      d: "M2 12C2 8.70017 2 7.05025 3.02513 6.02513C4.05025 5 5.70017 5 9 5H15C18.2998 5 19.9497 5 20.9749 6.02513C22 7.05025 22 8.70017 22 12C22 15.2998 22 16.9497 20.9749 17.9749C19.9497 19 18.2998 19 15 19H9C5.70017 19 4.05025 19 3.02513 17.9749C2 16.9497 2 15.2998 2 12Z",
    },
  ],
  ["path", { d: "M6 9H6.01M10 9H10.01M14 9H14.01M18 9H18.01M8 12H8.01M12 12H12.01M16 12H16.01" }],
  ["path", { d: "M8 15.5H16" }],
];
