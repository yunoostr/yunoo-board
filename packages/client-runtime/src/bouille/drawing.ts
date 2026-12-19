import { YUNOO_ACCESSORIES } from "@yunoo/contracts";

export const BOUILLE_ACCESSORIES = YUNOO_ACCESSORIES;
export type BouilleAccessory = (typeof BOUILLE_ACCESSORIES)[number];

export const BOUILLE_STATES = ["idle", "working", "waiting", "done", "error"] as const;
export type BouilleState = (typeof BOUILLE_STATES)[number];

/** Under this size the badge keeps its colour but loses its symbol. */
export const SYMBOL_MIN_SIZE = 32;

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

export const BADGE_CIRCLE = { cx: 86, cy: 14, r: 12 } as const;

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
      props: { d: "M80 80 L92 92", stroke: "#141418", strokeWidth: 4, strokeLinecap: "round" },
    },
    {
      tag: "circle",
      props: {
        cx: 73,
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
  strokeWidth: 2.2,
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;

export const BADGE_SYMBOLS = {
  working: [80, 86, 92].map((cx): BouilleShape => ({
    tag: "circle",
    props: { cx, cy: 14, r: 1.7, fill: SYMBOL_INK },
  })),
  waiting: [
    {
      tag: "path",
      props: {
        d: "M82.4 11.2 Q82.6 7.6 86 7.6 Q89.6 7.6 89.4 10.8 Q89.2 12.6 86 14 L86 15.6",
        ...SYMBOL_STROKE,
      },
    },
    { tag: "circle", props: { cx: 86, cy: 19, r: 1.3, fill: SYMBOL_INK } },
  ],
  done: [{ tag: "path", props: { d: "M81 14 L84.8 18 L91.4 10", ...SYMBOL_STROKE } }],
  error: [
    { tag: "path", props: { d: "M86 8 L86 14.6", ...SYMBOL_STROKE } },
    { tag: "circle", props: { cx: 86, cy: 18.6, r: 1.4, fill: SYMBOL_INK } },
  ],
} as const satisfies Record<Exclude<BouilleState, "idle">, ReadonlyArray<BouilleShape>>;

export const BADGE_RING = { stroke: "#111", strokeOpacity: 0.45, strokeWidth: 2 } as const;
