import { type AccessoryDrawing, drawAccessory, HAT_SINK } from "./accessories.ts";
import { blend, desaturate, mix, paleEdge, unlessClose } from "./color.ts";
import {
  BADGE_CIRCLE,
  BOUILLE_STATES,
  type BouilleAccessory,
  type BouilleState,
  INK,
} from "./drawing.ts";
import { type BouilleForm, FORM_POSES, type FormPose } from "./forms.ts";

/**
 * A bot's sculpted figure: a body with a shadow, a light and a gleam, its face, and its accessory.
 * Everything is a plain list of shapes, so each client draws it with its own SVG elements.
 */

/** Under this size the gleam is less than a pixel wide. */
const GLEAM_MIN_SIZE = 24;
/** Under this size an accessory loses its shades, glints and prints. */
const FINE_MIN_SIZE = 32;
/** From this size the badge shrinks, to leave more of the figure in sight. */
export const LARGE_SIZE = 48;

type Point = readonly [x: number, y: number];
type Outline = ReadonlyArray<Point>;

const parse = (points: string): Outline => {
  const values = points.split(" ").map(Number);
  return Array.from({ length: values.length / 2 }, (_, i) => [values[2 * i]!, values[2 * i + 1]!]);
};

const tenth = (value: number) => Math.round(value * 10) / 10;

/** A smooth closed curve through the points. */
const curve = (points: Outline) => {
  const n = points.length;
  let d = `M${tenth(points[0]![0])} ${tenth(points[0]![1])}`;
  for (let i = 0; i < n; i++) {
    const a = points[(i - 1 + n) % n]!;
    const b = points[i]!;
    const c = points[(i + 1) % n]!;
    const e = points[(i + 2) % n]!;
    d += `C${tenth(b[0] + (c[0] - a[0]) / 6)} ${tenth(b[1] + (c[1] - a[1]) / 6)} ${tenth(c[0] - (e[0] - b[0]) / 6)} ${tenth(c[1] - (e[1] - b[1]) / 6)} ${tenth(c[0])} ${tenth(c[1])}`;
  }
  return `${d}Z`;
};

/** The outward normal at a point, for an outline that turns clockwise on screen. */
const normal = (points: Outline, i: number): Point => {
  const n = points.length;
  const a = points[(i - 1 + n) % n]!;
  const b = points[(i + 1) % n]!;
  const x = b[1] - a[1];
  const y = a[0] - b[0];
  const length = Math.hypot(x, y) || 1;
  return [x / length, y / length];
};

/** The point that faces the light, at the top left. */
const litPoint = (points: Outline) => {
  const score = (point: Point, i: number) => {
    const [x, y] = normal(points, i);
    return (-x * 0.78 - y * 0.62) * 60 - point[0] * 0.25 - point[1] * 0.4;
  };
  const scores = points.map(score);
  return scores.indexOf(Math.max(...scores));
};

/** A short stroke that follows the outline around `at`, a few units inside it. */
const gleamAt = (points: Outline, at: number) => {
  const n = points.length;
  const [a, b, c] = [-1, 0, 1].map((offset): Point => {
    const i = (at + offset + n) % n;
    const [x, y] = normal(points, i);
    return [points[i]![0] - x * 6.4, points[i]![1] - y * 6.4];
  }) as [Point, Point, Point];
  const control = [b[0] * 2 - (a[0] + c[0]) / 2, b[1] * 2 - (a[1] + c[1]) / 2] as const;
  return `M${tenth(a[0])} ${tenth(a[1])}Q${tenth(control[0])} ${tenth(control[1])} ${tenth(c[0])} ${tenth(c[1])}`;
};

export type BodyPaths = { shadow: string; light: string; gleam: string };

type FormOutlines = {
  shadow: ReadonlyArray<Outline>;
  light: ReadonlyArray<Outline>;
  lit: number;
  /** The paths of each pose, in the order of `BOUILLE_STATES`. */
  rest: ReadonlyArray<BodyPaths>;
};

const outlinesByForm = new Map<BouilleForm, FormOutlines>();

const outlinesOf = (form: BouilleForm): FormOutlines => {
  const known = outlinesByForm.get(form);
  if (known) return known;
  const poses = FORM_POSES[form];
  const shadow = BOUILLE_STATES.map((state) => parse(poses[state].shadow));
  const light = BOUILLE_STATES.map((state) => parse(poses[state].light));
  const lit = litPoint(shadow[0]!);
  const rest = shadow.map((outline, i) => ({
    shadow: curve(outline),
    light: curve(light[i]!),
    gleam: gleamAt(outline, lit),
  }));
  const outlines = { shadow, light, lit, rest };
  outlinesByForm.set(form, outlines);
  return outlines;
};

/** How much of each pose the body takes, in the order of `BOUILLE_STATES`; the sum is 1. */
export type PoseWeights = ReadonlyArray<number>;

const blendOutlines = (outlines: ReadonlyArray<Outline>, weights: PoseWeights): Outline =>
  outlines[0]!.map((_, i) => {
    let x = 0;
    let y = 0;
    for (let k = 0; k < weights.length; k++) {
      const weight = weights[k]!;
      if (weight === 0) continue;
      x += outlines[k]![i]![0] * weight;
      y += outlines[k]![i]![1] * weight;
    }
    return [x, y];
  });

export const restingBody = (form: BouilleForm, state: BouilleState) =>
  outlinesOf(form).rest[BOUILLE_STATES.indexOf(state)]!;

/** The body between several poses. */
export const blendedBody = (form: BouilleForm, weights: PoseWeights): BodyPaths => {
  const { shadow, light, lit } = outlinesOf(form);
  const outline = blendOutlines(shadow, weights);
  return {
    shadow: curve(outline),
    light: curve(blendOutlines(light, weights)),
    gleam: gleamAt(outline, lit),
  };
};

type Offset = { x: number; y: number };

/**
 * How far the eyes and the hat's place are from where the drawing of `state` puts them, and how many
 * degrees the head has turned around the hat's place in that drawing, `pivot`.
 */
export const blendedAnchors = (form: BouilleForm, weights: PoseWeights, state: BouilleState) => {
  const poses = FORM_POSES[form];
  const offset = (anchor: "eyes" | "head"): Offset => {
    const home = poses[state][anchor];
    let x = 0;
    let y = 0;
    BOUILLE_STATES.forEach((other, i) => {
      x += (poses[other][anchor].x - home.x) * weights[i]!;
      y += (poses[other][anchor].y - home.y) * weights[i]!;
    });
    return { x: tenth(x), y: tenth(y) };
  };
  const home = poses[state].head;
  const tilt = BOUILLE_STATES.reduce(
    (sum, other, i) => sum + (poses[other].head.tilt - home.tilt) * weights[i]!,
    0,
  );
  return {
    eyes: offset("eyes"),
    head: { ...offset("head"), tilt: tenth(tilt), pivot: { x: home.x, y: home.y + HAT_SINK } },
  };
};

const EYE_GAP = 14;
const CHEEK_GAP = 26;
const EYE_MOODS = {
  idle: { scaleY: 1, lift: 0 },
  working: { scaleY: 0.74, lift: 1.5 },
  waiting: { scaleY: 1.13, lift: -2 },
  done: { scaleY: 1, lift: 0 },
  error: { scaleY: 0.72, lift: 2 },
} as const satisfies Record<BouilleState, { scaleY: number; lift: number }>;

export const FIGURE_EYE = { rx: 6.2, ry: 9, glint: { cx: -2, cy: -3.6, r: 2 } } as const;
export const FIGURE_SHUT_EYE_STROKE = {
  stroke: INK,
  strokeWidth: 3.6,
  strokeLinecap: "round",
} as const;
export const FIGURE_BROW_STROKE = {
  stroke: INK,
  strokeWidth: 2.8,
  strokeLinecap: "round",
} as const;
export const FIGURE_GLEAM_STROKE = {
  stroke: "#ffffff",
  strokeOpacity: 0.6,
  strokeWidth: 3,
  strokeLinecap: "round",
} as const;

/** The status badge of a figure or a photo: smaller on a large one, still in the bottom right corner. */
export const figureBadge = (size: number) => {
  const scale = size >= LARGE_SIZE ? 0.72 : 1;
  const gap = size >= LARGE_SIZE ? 4.5 : 6;
  const centre = tenth(100 - (100 - BADGE_CIRCLE.cx) * scale);
  return {
    transform:
      scale === 1
        ? undefined
        : `translate(${100 - 100 * scale} ${100 - 100 * scale}) scale(${scale})`,
    cutout: { cx: centre, cy: centre, r: tenth(BADGE_CIRCLE.r * scale + gap) },
  };
};

/** Past this point the right eye of a small figure would be mostly behind the badge. */
const SMALL_FACE_LIMIT = { x: 45, y: 59.2 };

/** The face steps aside for the badge, further when the form wears it low or to the right. */
const faceOffset = (eyes: FormPose["eyes"], state: BouilleState, size: number): Offset => {
  if (state === "idle") return { x: 0, y: 0 };
  if (size >= LARGE_SIZE) return { x: -2, y: -1 };
  return {
    x: Math.min(-6, SMALL_FACE_LIMIT.x - eyes.x),
    y: Math.min(-3, SMALL_FACE_LIMIT.y - eyes.y),
  };
};

type FigureInput = {
  form: BouilleForm;
  color: string;
  accessory: BouilleAccessory;
  state: BouilleState;
  size: number;
};

const eye = (side: "l" | "r", state: BouilleState, x: number, y: number, scale: number) => {
  const mood = EYE_MOODS[state];
  /** Where the open eye goes: its centre, which a blink closes on, and its scale. */
  const place = {
    x,
    y: y + mood.lift,
    scaleX: scale,
    scaleY: Math.round(scale * mood.scaleY * 100) / 100,
  };
  return {
    side,
    place,
    open: `translate(${place.x} ${place.y}) scale(${place.scaleX} ${place.scaleY})`,
    shut: `M${x - 6} ${y + 2.5}Q${x} ${y - 6.5} ${x + 6} ${y + 2.5}`,
  };
};

const draw = ({ form, accessory, state, size, ...input }: FigureInput) => {
  const color = state === "error" ? desaturate(input.color, 0.4) : input.color;
  const pose = FORM_POSES[form][state];
  const aside = faceOffset(pose.eyes, state, size);
  const x = tenth(pose.eyes.x + aside.x);
  const y = tenth(pose.eyes.y + aside.y);
  const worn = drawAccessory(accessory, color, pose, { x, y });
  const fine = size >= FINE_MIN_SIZE;
  return {
    color,
    shade: mix(color, -0.2),
    edge: paleEdge(color),
    gleam: size >= GLEAM_MIN_SIZE,
    eyes: [
      eye("l", state, x - EYE_GAP, y, worn?.leftEyeScale ?? 1),
      eye("r", state, x + EYE_GAP, y, 1),
    ],
    brows:
      state === "error"
        ? `M${x - EYE_GAP - 6} ${y - 9.5}l9 -4.5M${x + EYE_GAP + 6} ${y - 9.5}l-9 -4.5`
        : null,
    cheeks: [-CHEEK_GAP, CHEEK_GAP].map((dx) => ({ cx: x + dx, cy: y + 13.5, rx: 4.8, ry: 2.8 })),
    blush: unlessClose(color, "#ff8fb1", blend(color, "#a51f4f", 0.42)),
    accessory: worn && !fine ? withoutFineShapes(worn) : worn,
    rim: mix(color, -0.52),
    tear:
      state === "error"
        ? `M${pose.eyes.x + 27} ${pose.eyes.y - 20}c3 5 4 8 1.5 10c-2.5 1.5 -5 -1 -3.5 -5Z`
        : null,
  };
};

const withoutFineShapes = (drawing: AccessoryDrawing): AccessoryDrawing => ({
  ...drawing,
  objects: drawing.objects.map((object) => ({
    ...object,
    shapes: object.shapes.filter((shape) => !shape.fine),
  })),
});

export type Figure = ReturnType<typeof draw>;

/** Lists show the same few bots over and over: each distinct drawing is only worked out once. */
const drawn = new Map<string, Figure>();
const DRAWN_MAX = 2000;

export const drawFigure = (input: FigureInput): Figure => {
  const { form, color, accessory, state, size } = input;
  const tier = size >= LARGE_SIZE ? 3 : size >= FINE_MIN_SIZE ? 2 : size >= GLEAM_MIN_SIZE ? 1 : 0;
  const key = `${form} ${color} ${accessory} ${state} ${tier}`;
  const known = drawn.get(key);
  if (known) return known;
  if (drawn.size >= DRAWN_MAX) drawn.clear();
  const figure = draw(input);
  drawn.set(key, figure);
  return figure;
};
