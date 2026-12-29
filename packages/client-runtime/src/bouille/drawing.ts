import { BOT_ACCESSORIES } from "@yunoo/contracts";

export const BOUILLE_ACCESSORIES = BOT_ACCESSORIES;
export type BouilleAccessory = (typeof BOUILLE_ACCESSORIES)[number];

export const BOUILLE_STATES = ["idle", "working", "waiting", "done", "error"] as const;
export type BouilleState = (typeof BOUILLE_STATES)[number];

/** Under this size the badge keeps its colour but loses its symbol. */
export const SYMBOL_MIN_SIZE = 20;

export const INK = "#121318";

export const BADGES = {
  working: "#3fcf8e",
  waiting: "#f5b83d",
  done: "#8ab4ff",
  error: "#ff5d5d",
} as const;

// Kept inside the 100-unit box: the native SVG on iOS and Android clips what overflows it.
export const BADGE_CIRCLE = { cx: 79, cy: 79, r: 21 } as const;

/** The mask that cuts a face around its badge covers the face as it moves past the 100-unit box. */
export const BADGE_CUTOUT = { area: { x: -50, y: -50, width: 200, height: 200 } } as const;

type Paint = {
  fill?: string;
  fillOpacity?: number;
  stroke?: string;
  strokeOpacity?: number;
  strokeWidth?: number;
  strokeLinecap?: "round";
  strokeLinejoin?: "round";
  transform?: string;
};

/** A drawing primitive; `props` are valid on both the DOM and `react-native-svg` elements. */
export type BouilleShape =
  | { tag: "path"; props: Paint & { d: string } }
  | { tag: "circle"; props: Paint & { cx: number; cy: number; r: number } }
  | {
      tag: "rect";
      props: Paint & { x: number; y: number; width: number; height: number; rx: number };
    }
  | { tag: "ellipse"; props: Paint & { cx: number; cy: number; rx: number; ry: number } };

export const shapeKey = (shape: BouilleShape) => `${shape.tag}:${JSON.stringify(shape.props)}`;

const SYMBOL_INK = "#111";
const SYMBOL_STROKE = {
  fill: "none",
  stroke: SYMBOL_INK,
  strokeWidth: 3.8,
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;

export const BADGE_SYMBOLS = {
  working: [68.5, 79, 89.5].map((cx): BouilleShape => ({
    tag: "circle",
    props: { cx, cy: 79, r: 3, fill: SYMBOL_INK },
  })),
  waiting: [
    {
      tag: "path",
      props: {
        d: "M72.7 74.1 Q73.05 67.8 79 67.8 Q85.3 67.8 84.95 73.4 Q84.6 76.55 79 79 L79 81.8",
        ...SYMBOL_STROKE,
      },
    },
    { tag: "circle", props: { cx: 79, cy: 87.75, r: 2.3, fill: SYMBOL_INK } },
  ],
  done: [{ tag: "path", props: { d: "M70.25 79 L76.9 86 L88.45 72", ...SYMBOL_STROKE } }],
  error: [
    { tag: "path", props: { d: "M79 68.5 L79 80.05", ...SYMBOL_STROKE } },
    { tag: "circle", props: { cx: 79, cy: 87.05, r: 2.45, fill: SYMBOL_INK } },
  ],
} as const satisfies Record<Exclude<BouilleState, "idle">, ReadonlyArray<BouilleShape>>;

/** The number of decisions a waiting bot shows in place of its "?", baseline set to centre it. */
export const BADGE_COUNT = {
  x: BADGE_CIRCLE.cx,
  y: BADGE_CIRCLE.cy + 9.5,
  fontSize: 27,
  fontWeight: "bold",
  fill: SYMBOL_INK,
  textAnchor: "middle",
} as const;

/**
 * The badge's text instead of its symbol: the decisions waiting on the user, if any. A failed bot
 * keeps its red badge but shows them too, so a failure never hides a question.
 */
export const badgeCount = (state: BouilleState, count = 0) =>
  (state === "waiting" || state === "error") && count > 0
    ? count > 9
      ? "9+"
      : String(count)
    : null;
