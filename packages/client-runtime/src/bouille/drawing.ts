import { YUNOO_ACCESSORIES } from "@yunoo/contracts";

export const BOUILLE_ACCESSORIES = YUNOO_ACCESSORIES;
export type BouilleAccessory = (typeof BOUILLE_ACCESSORIES)[number];

export const BOUILLE_STATES = ["idle", "working", "waiting", "done", "error"] as const;
export type BouilleState = (typeof BOUILLE_STATES)[number];

/** Under this size the badge keeps its colour but loses its symbol. */
export const SYMBOL_MIN_SIZE = 20;

const channels = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));

export const desaturate = (hex: string, amount: number) => {
  const c = channels(hex);
  const grey = c[0]! * 0.3 + c[1]! * 0.59 + c[2]! * 0.11;
  return `#${c
    .map((v) =>
      Math.round(v + (grey - v) * amount)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
};

export const BODY =
  "M50 16 C77 16 92 36 92 58 C92 80 74 91 50 91 C26 91 8 80 8 58 C8 36 23 16 50 16 Z";
export const INK = "#121318";
export const CHEEK = "#ff8fb1";

export const EYES = [
  { side: "l", x: 37 },
  { side: "r", x: 63 },
] as const;

export const BADGES = {
  working: "#3fcf8e",
  waiting: "#f5b83d",
  done: "#8ab4ff",
  error: "#ff5d5d",
} as const;

// Kept inside the 100-unit box: the native SVG on iOS and Android clips what overflows it.
export const BADGE_CIRCLE = { cx: 79, cy: 79, r: 21 } as const;

/**
 * Masks the face around the badge: a gap of 6 units where the face is not drawn, so the page shows
 * through whatever its colour. The area covers the face as it moves past the 100-unit box.
 */
export const BADGE_CUTOUT = {
  area: { x: -50, y: -50, width: 200, height: 200 },
  circle: { cx: BADGE_CIRCLE.cx, cy: BADGE_CIRCLE.cy, r: BADGE_CIRCLE.r + 6 },
} as const;

// Emotion lives in the eyes: a vertical scale and a lift of the whole pair.
export const EYE_SHAPES = {
  idle: { scaleY: 1, lift: 0 },
  working: { scaleY: 0.72, lift: 1.5 },
  waiting: { scaleY: 1.12, lift: -2.5 },
  done: { scaleY: 1, lift: 0 },
  error: { scaleY: 0.6, lift: 2 },
} as const satisfies Record<BouilleState, { scaleY: number; lift: number }>;

export const EYE_OPEN = {
  rx: 5.7,
  ry: 8.4,
  glint: { cx: -1.8, cy: -3.3, r: 1.7 },
} as const;

/** The arc of a closed or joyful eye centred on `x`. */
export const closedEyePath = (x: number) => `M${x - 5.5} 57 Q${x} 49 ${x + 5.5} 57`;

export const CLOSED_EYE_STROKE = { stroke: INK, strokeWidth: 3.2, strokeLinecap: "round" } as const;

export const CHEEKS = [
  { cx: 23, cy: 70, rx: 4.5, ry: 2.5 },
  { cx: 77, cy: 70, rx: 4.5, ry: 2.5 },
] as const;

export const CHEEK_OPACITY = 0.9;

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

const RIM = { stroke: "#fff", strokeOpacity: 0.35, strokeWidth: 0.8 } as const;
const HEADPHONE_CUP = { y: 48, width: 13, height: 21, rx: 6.5, fill: "#2c2c33", ...RIM } as const;
const LENS = {
  r: 12,
  fill: "#ffffff",
  fillOpacity: 0.08,
  stroke: "#141418",
  strokeWidth: 2.6,
} as const;
const BERET = { fill: "#24242c", ...RIM } as const;

export const ACCESSORY_SHAPES = {
  headphones: [
    {
      tag: "path",
      props: {
        d: "M13 58 Q13 13 50 13 Q87 13 87 58",
        fill: "none",
        stroke: "#1d1d22",
        strokeWidth: 5,
        strokeLinecap: "round",
      },
    },
    { tag: "rect", props: { x: 4, ...HEADPHONE_CUP } },
    { tag: "rect", props: { x: 83, ...HEADPHONE_CUP } },
  ],
  glasses: [
    { tag: "circle", props: { cx: 37, cy: 54, ...LENS } },
    { tag: "circle", props: { cx: 63, cy: 54, ...LENS } },
    {
      tag: "path",
      props: { d: "M48 52 Q50 50 52 52", fill: "none", stroke: "#141418", strokeWidth: 2.6 },
    },
  ],
  hardhat: [
    { tag: "path", props: { d: "M19 31 Q21 7 50 7 Q79 7 81 31 Z", fill: "#f5c542" } },
    { tag: "rect", props: { x: 13, y: 27, width: 74, height: 7.5, rx: 3.75, fill: "#dfab22" } },
    { tag: "rect", props: { x: 46.5, y: 7.5, width: 7, height: 21, rx: 3, fill: "#e8b628" } },
  ],
  beret: [
    {
      tag: "ellipse",
      props: { cx: 45, cy: 19, rx: 27, ry: 8.5, transform: "rotate(-12 45 19)", ...BERET },
    },
    { tag: "circle", props: { cx: 40, cy: 9.5, r: 3.2, ...BERET } },
  ],
  magnifier: [
    {
      tag: "path",
      props: { d: "M20 80 L8 92", stroke: "#141418", strokeWidth: 4, strokeLinecap: "round" },
    },
    {
      tag: "circle",
      props: {
        cx: 27,
        cy: 73,
        r: 10,
        fill: "#ffffff",
        fillOpacity: 0.25,
        stroke: "#141418",
        strokeWidth: 3,
      },
    },
  ],
} as const satisfies Record<BouilleAccessory, ReadonlyArray<BouilleShape>>;

export const shapeKey = (shape: BouilleShape) => `${shape.tag}:${JSON.stringify(shape.props)}`;

export const TEAR: BouilleShape = {
  tag: "path",
  props: { d: "M86 34 C89 39 90 42 87.5 44 C85 45.5 82.5 43 84 39 Z", fill: "#9fd8ff" },
};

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
