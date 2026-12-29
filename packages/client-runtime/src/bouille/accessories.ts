import type { BouilleAccessory, BouilleShape } from "./drawing.ts";
import { INK } from "./drawing.ts";
import { mix, unlessClose } from "./color.ts";
import type { FormPose } from "./forms.ts";

/** `tilt` in degrees. */
type Place = { x: number; y: number; scale: number; tilt: number };

/** A primitive of an object; `fine` ones are only drawn where they can be seen. */
type ObjectShape = BouilleShape & { fine?: true };

/** Shapes drawn together, in their own coordinates, over a rim in a dark shade of the bot. */
type AccessoryObject = {
  transform?: string;
  /** The same transform in numbers: the phone's SVG would parse the text again for every bot. */
  place?: Place;
  rim?: { width: number; shapes: ReadonlyArray<BouilleShape> };
  shapes: ReadonlyArray<ObjectShape>;
};

export type AccessoryDrawing = {
  /** Follows the hat's place or the eyes when the pose changes. */
  anchor: "head" | "eyes";
  /** How much of the head's tilt it takes. */
  turn: number;
  /** Under the eyes. */
  behind: ReadonlyArray<BouilleShape>;
  objects: ReadonlyArray<AccessoryObject>;
  /** The left eye, seen through a lens. */
  leftEyeScale?: number;
};

const WHITE = "#ffffff";
const CREAM = "#fbf7ee";
const YELLOW = "#f6c445";
const STEEL = "#b9ccd9";

const path = (d: string, fill?: string): BouilleShape => ({
  tag: "path",
  props: fill === undefined ? { d } : { d, fill },
});
const line = (d: string, strokeWidth: number, stroke: string, opacity?: number): BouilleShape => ({
  tag: "path",
  props: {
    d,
    fill: "none",
    stroke,
    strokeWidth,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    ...(opacity === undefined ? {} : { strokeOpacity: opacity }),
  },
});
const circle = (cx: number, cy: number, r: number, fill?: string): BouilleShape => ({
  tag: "circle",
  props: fill === undefined ? { cx, cy, r } : { cx, cy, r, fill },
});
const fine = (shape: BouilleShape): ObjectShape => ({ ...shape, fine: true });
const round = (value: number) => Math.round(value * 100) / 100;

/** The width of the rim around an object, whatever the object's scale. */
const RIM = 4;

const placed = (
  at: Place,
  silhouette: ReadonlyArray<string>,
  shapes: ReadonlyArray<ObjectShape>,
): AccessoryObject => {
  const place = { x: round(at.x), y: round(at.y), scale: round(at.scale), tilt: round(at.tilt) };
  return {
    transform: `translate(${place.x} ${place.y}) rotate(${place.tilt}) scale(${place.scale})`,
    place,
    rim: { width: round(RIM / at.scale), shapes: silhouette.map((d) => path(d)) },
    shapes,
  };
};

const hardhat = (body: string, at: Place) => {
  const yellow = unlessClose(body, YELLOW, CREAM, 45);
  const dome = "M-30 2C-30 -11 -17 -18 0 -18S30 -11 30 2Z";
  const brim = "M-37 0q0 -4.5 4.5 -4.5h65q4.5 0 4.5 4.5t-4.5 4.5h-65q-4.5 0 -4.5 -4.5Z";
  return placed(
    at,
    [dome, brim],
    [
      path(dome, yellow),
      fine(path("M13 -16.1C23 -13 30 -7 30 2H17C19 -5 17 -12 13 -16.1Z", mix(yellow, -0.16))),
      path("M-5 -17.7Q0 -19.5 5 -17.7V0H-5Z", mix(yellow, -0.16)),
      path(brim, mix(yellow, -0.07)),
      path(
        "M-32.5 4.5h65q4.5 0 4.5 -4.5l-.4 -1.8q-1 3 -4 3h-65q-3 0 -4.2 -2.5l-.4 1.3q0 4.5 4.5 4.5Z",
        mix(yellow, -0.26),
      ),
      fine(line("M-23 -5Q-20 -11.5 -13 -13.5", 2.6, WHITE, 0.7)),
    ],
  );
};

const beret = (body: string, at: Place) => {
  const red = unlessClose(body, "#d8433f", "#37508f");
  const felt = "M-29 6C-37 -4 -20 -17 4 -17C27 -17 38 -5 29 6C18 9.5 -18 9.5 -29 6Z";
  return placed(
    at,
    [felt, "M2 -16l3 -5"],
    [
      line("M2 -15l2.5 -5", 4, mix(red, -0.25)),
      path(felt, red),
      path(
        "M29 6C18 9.5 -18 9.5 -29 6q-1 -1.2 -1.8 -2.6C-12 6 14 5 32.6 -1.5Q33 2 29 6Z",
        mix(red, -0.26),
      ),
      fine(line("M-23 -4Q-17 -10 -8 -11.5", 2.6, WHITE, 0.55)),
    ],
  );
};

const cap = (at: Place) => {
  const navy = "#2f4a8c";
  const crown = "M-24 -3C-38 -15 -20 -19 0 -19S38 -15 24 -3Z";
  const visor = "M-25 3C-14 -2 14 -2 25 3C24 11 12 12.5 0 12.5S-24 11 -25 3Z";
  const band = "M-25 -5C-12 -8 12 -8 25 -5V4C12 0 -12 0 -25 4Z";
  return placed(
    at,
    [crown, visor, band],
    [
      path(crown, CREAM),
      fine(path("M14 -18C32 -16.5 34 -11 24 -3H12Q18 -11 14 -18Z", "#d9d2c4")),
      path(visor, mix(navy, -0.45)),
      fine(line("M-15 5.5Q-8 3.5 0 3.5", 2, WHITE, 0.35)),
      path(band, navy),
      line("M-23.5 1.2C-12 -2.5 12 -2.5 23.5 1.2", 2.6, YELLOW),
      circle(0, -7, 6.2, YELLOW),
      fine(
        path(
          "M0 -10.5l1.1 2.3 2.5 .3 -1.8 1.7 .5 2.5L0 -3.4 -2.3 -2.2l.5 -2.5 -1.8 -1.7 2.5 -.3Z",
          "#a8730f",
        ),
      ),
    ],
  );
};

/** A flask stays more upright than a hat. */
const FLASK_TURN = 0.5;

const flask = (body: string, at: Place) => {
  const liquid = unlessClose(body, "#a6df3f", "#ff7fb0");
  const glass = "M-5.5 -22V-13L-15.5 2.5Q-18 8 -12 8H12Q18 8 15.5 2.5L5.5 -13V-22Z";
  const bubble = (cx: number, cy: number, r: number): ObjectShape => ({
    tag: "circle",
    props: { cx, cy, r, fill: WHITE, fillOpacity: 0.85 },
    fine: true,
  });
  return placed(
    at,
    [glass, "M-7.5 -23h15"],
    [
      path(glass, "#eef6fb"),
      path("M-11 -4.5Q-5 -7.5 0 -4.5T11 -4.5L15.5 2.5Q18 8 12 8H-12Q-18 8 -15.5 2.5Z", liquid),
      fine(path("M11 -4.5L15.5 2.5Q18 8 12 8H3Q11 4 8 -4.2Q9.5 -4 11 -4.5Z", mix(liquid, -0.2))),
      bubble(-5, 2.2, 2.3),
      bubble(2, -1, 1.5),
      line("M-7 -22.5h14", 4.4, STEEL),
    ],
  );
};

const tag = (body: string, at: Place) => {
  const card = unlessClose(body, "#ffd766", CREAM, 60);
  const outline = "M0 0L9.5 7V31Q9.5 34 6.5 34H-6.5Q-9.5 34 -9.5 31V7Z";
  return placed(
    at,
    [outline],
    [
      path(outline, card),
      fine(path("M9.5 7V31Q9.5 34 6.5 34H2Q6 31 6 27V4.4Z", mix(card, -0.16))),
      circle(0, 8, 2.7, INK),
      line("M-4.5 17h9M-4.5 23h9M-4.5 29h4.5", 2.8, mix(card, -0.6)),
    ],
  );
};

const pencil = (at: Place) =>
  placed(
    at,
    ["M-4.7 -20h9.4V13L0 24L-4.7 13Z", "M-4.7 -21v-4q0 -2 2 -2h5.4q2 0 2 2v4Z"],
    [
      path("M-4.7 -20v-5q0 -2.5 2.5 -2.5h4.4q2.5 0 2.5 2.5v5Z", "#ff8fa6"),
      path("M-4.7 -21h9.4v4.6h-9.4Z", STEEL),
      path("M-4.7 -16.5h9.4V13h-9.4Z", YELLOW),
      fine(path("M1.5 -16.5h3.2V13H1.5Z", "#d9a326")),
      path("M-4.7 13h9.4L0 24Z", "#fbe3c0"),
      path("M-2.1 19.2h4.2L0 24Z", INK),
    ],
  );

const magnifier = (x: number, y: number): AccessoryObject => ({
  transform: `translate(${x} ${y})`,
  place: { x, y, scale: 1, tilt: 0 },
  rim: {
    width: 8.6,
    shapes: [
      { tag: "circle", props: { cx: 0, cy: 0, r: 14, fill: "none" } },
      { tag: "path", props: { d: "M-10 10L-19 20", strokeWidth: 13 } },
    ],
  },
  shapes: [
    line("M-10.5 11L-19 20.5", 8, "#8a5a3a"),
    fine(line("M-11.5 10.5L-19 18.8", 2.4, WHITE, 0.4)),
    {
      tag: "circle",
      props: { cx: 0, cy: 0, r: 14, fill: "none", stroke: YELLOW, strokeWidth: 4.6 },
    },
    fine({
      tag: "path",
      props: {
        d: "M9.9 -9.9A14 14 0 0 1 -9.9 9.9",
        fill: "none",
        stroke: "#cf9a22",
        strokeWidth: 4.6,
      },
    }),
    fine(line("M-8.5 -4.5Q-6.5 -8 -3 -9", 2.4, WHITE, 0.95)),
  ],
});

const glasses = (x: number, y: number): AccessoryObject => ({
  shapes: [
    ...[-14, 14].map((dx): BouilleShape => ({
      tag: "circle",
      props: {
        cx: x + dx,
        cy: y,
        r: 12.3,
        fill: WHITE,
        fillOpacity: 0.22,
        stroke: INK,
        strokeWidth: 3.4,
      },
    })),
    line(`M${x - 2} ${y - 2}q2 -1.8 4 0`, 3.2, INK),
    fine(
      line(`M${x - 21} ${y - 4}q1.5 -3.5 4.5 -5M${x + 7} ${y - 4}q1.5 -3.5 4.5 -5`, 2, WHITE, 0.85),
    ),
  ],
});

const headphones = (body: string, sides: FormPose["sides"]): AccessoryObject => {
  const { y, top } = sides;
  // The cups stay in the box, which the native SVG clips.
  const left = Math.max(sides.left, 7) + 3;
  const right = Math.min(sides.right, 93) - 3;
  const band = `M${left} ${y - 6}C${left - 2} ${top - 7} ${right + 2} ${top - 7} ${right} ${y - 6}`;
  const cup = unlessClose(body, "#ff7a59", "#3fb8e8");
  const cupAt = (x: number) => ({ x: x - 6.5, y: y - 13, width: 13, height: 25, rx: 6.5 });
  return {
    rim: {
      width: 4,
      shapes: [
        { tag: "path", props: { d: band, fill: "none", strokeWidth: 9.4 } },
        { tag: "rect", props: cupAt(left) },
        { tag: "rect", props: cupAt(right) },
      ],
    },
    shapes: [
      line(band, 5.4, CREAM),
      ...[left, right].flatMap((x, i): Array<ObjectShape> => [
        { tag: "rect", props: { ...cupAt(x), fill: cup } },
        fine({
          tag: "rect",
          props: {
            ...cupAt(x),
            x: i === 0 ? x + 1 : x - 6.5,
            width: 5.5,
            rx: 2.7,
            fill: mix(cup, -0.24),
          },
        }),
      ]),
    ],
  };
};

/** How far a hat sinks on the head, in drawing units. */
export const HAT_SINK = 3;

const onHead = (object: AccessoryObject, turn = 1): AccessoryDrawing => ({
  anchor: "head",
  turn,
  behind: [],
  objects: [object],
});

/**
 * An accessory on a body of colour `body` in `pose`. `face` is where the eyes really are, once they
 * made room for a badge: only what is worn on them moves along.
 */
export function drawAccessory(
  accessory: BouilleAccessory,
  body: string,
  pose: FormPose,
  face: FormPose["eyes"],
): AccessoryDrawing | null {
  const { eyes, head, sides } = pose;
  // A hat never sinks under the top of the box, however high the head is.
  const under = (reach: number, sink = HAT_SINK) => Math.max(head.y + sink, reach + 3);
  switch (accessory) {
    case "none":
      return null;
    case "hardhat":
    case "cap": {
      const at = {
        x: head.x,
        y: under((accessory === "hardhat" ? 21 : 23) * head.scale),
        scale: head.scale * (head.x + 37 * head.scale > 97 ? 0.92 : 1),
        tilt: head.tilt,
      };
      return onHead(accessory === "hardhat" ? hardhat(body, at) : cap(at));
    }
    case "beret": {
      const scale = head.scale * 0.9;
      return onHead(
        beret(body, {
          x: head.x - 2 * head.scale,
          y: under(25 * scale, 2),
          scale,
          tilt: head.tilt - 9,
        }),
      );
    }
    case "flask": {
      const scale = Math.min(Math.max(head.scale * 0.98, 0.62), 0.88);
      return onHead(
        flask(body, { x: head.x, y: under(25.5 * scale), scale, tilt: head.tilt * FLASK_TURN }),
        FLASK_TURN,
      );
    }
    case "pencil":
      return {
        anchor: "eyes",
        turn: 0,
        behind: [],
        objects: [pencil({ x: eyes.x + 27, y: eyes.y - 28, scale: 0.74, tilt: 26 })],
      };
    case "tag": {
      // Beside the left eye, even when the face steps far aside.
      const x = round(Math.min(eyes.x - 33, face.x - 27));
      const y = eyes.y - 9;
      const string = `M${x + 7} ${y - 8}Q${x - 4} ${y - 6} ${x - 1} ${y + 6}`;
      return {
        anchor: "eyes",
        turn: 0,
        behind: [],
        objects: [
          // The string is the rim itself: a dark line in the bot's own shade.
          {
            rim: { width: 2.4, shapes: [{ tag: "path", props: { d: string, fill: "none" } }] },
            shapes: [],
          },
          tag(body, { x, y, scale: 0.82, tilt: 10 }),
        ],
      };
    }
    case "magnifier":
      return {
        anchor: "eyes",
        turn: 0,
        behind: [circle(face.x - 14, face.y, 15, mix(body, 0.62))],
        objects: [magnifier(face.x - 14, face.y)],
        leftEyeScale: 1.28,
      };
    case "glasses":
      return { anchor: "eyes", turn: 0, behind: [], objects: [glasses(face.x, face.y)] };
    case "headphones":
      return { anchor: "eyes", turn: 0, behind: [], objects: [headphones(body, sides)] };
  }
}
