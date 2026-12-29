import { type CSSProperties, useId } from "react";

import { outlinePath } from "./handMotion";
import { CARET, FINGERS_ON_PEN, type Hand, HAND_SCALE, HANDS } from "./hands";

/** Set colors, not the theme's: a hand is drawn over a person's design, the same on every theme. */
export const INK = "#121318";
const WHITE = "#fff";
const PEN_COLOR = "#23252d";
const PEN_RING = "#f4c64a";
/** A hairline, so the white edge shows on a white page, and a little depth. */
const SHADOW =
  "drop-shadow(0 0 0.5px rgb(18 19 24 / 55%)) drop-shadow(0 1px 1.5px rgb(0 0 0 / 26%))";
const HAND_NAMES = Object.keys(HANDS) as ReadonlyArray<Hand>;

const COLOR = "var(--bot-hand)";
const darker = (share: number) => `color-mix(in srgb, ${COLOR} ${100 - share}%, #000)`;
const lighter = (share: number) => `color-mix(in srgb, ${COLOR} ${100 - share}%, #fff)`;

/** The white edge of a light bot is lost on a light page: it gets a dark one around it. */
export const isLightColor = (color: string) => {
  const [red, green, blue] = [1, 3, 5].map((at) => Number.parseInt(color.slice(at, at + 2), 16));
  return 0.3 * red! + 0.59 * green! + 0.11 * blue! > 205;
};

const PEN_PLACE = "translate(-6.93 11.2) rotate(54.83)";
const PEN_BODY = "M22 -6.3 H115.73 A6.3 6.3 0 0 1 115.73 6.3 H22 Z";
const PEN_NIB = "M0 0 C6 -1 12 -3 16 -6.6 L23 -6.3 V6.3 L16 6.6 C12 3 6 1 0 0Z";
const CARET_PLACE = "translate(-86 -110)";
const CARET_PATH = outlinePath(CARET);
const FINGER_PATHS = FINGERS_ON_PEN.map(outlinePath);

const KEY_WIDTH = 19.04;
const KEYS = [-19, 6.6].flatMap((y, row) =>
  Array.from({ length: 5 }, (_, column) => ({
    x: column * 22.24,
    y,
    /** The finger it goes down with. */
    finger: row === 0 && column > 0 && column < 4 ? column - 1 : null,
  })),
);

const FOLDS: { readonly [Name in Hand]?: ReadonlyArray<string> } = {
  point: ["M46.8 44.9Q50.7 50.7 55.9 56.3", "M64.9 38.8Q68.4 43.6 71.2 49.6"],
  draw: ["M46.8 44.9Q50.7 50.7 55.9 56.3", "M64.9 38.8Q68.4 43.6 71.2 49.6"],
  move: ["M43.4 24.5Q43.8 30 45.4 35.5", "M63.4 25Q62.9 30.5 61.2 36"],
};
const SHINES: { readonly [Name in Hand]: string } = {
  point: "M13.2 23Q17.5 29.1 22.6 34.7",
  grab: "M21.5 20Q23 26 26 32",
  move: "M25.6 27Q27 23.4 30.6 21.6",
  write: "M22.5 27Q23.8 33 26.5 39",
  draw: "M12.9 31.6Q18 33 22.9 35.7",
  think: "M24 37Q28 31 34 27",
};
const MOVE_CROSS =
  "M0 -13V13M-13 0H13M-4.5 -9.5L0 -14L4.5 -9.5M-4.5 9.5L0 14L4.5 9.5M-9.5 -4.5L-14 0L-9.5 4.5M9.5 -4.5L14 0L9.5 4.5";
const THOUGHTS = [33, 50, 67];

/** Puts the hand's tip at the origin, wherever that is. */
export const handTransform = ([x, y]: readonly [number, number], lean = 0) =>
  `rotate(${lean}) scale(${HAND_SCALE}) translate(${-x} ${-y})`;

/**
 * A hand, with its tip at the origin of the SVG. `BotCursor` animates it through the `data-`
 * attributes: it holds the details of every hand for that when `animated`, and shows one's.
 */
export function HandDrawing({
  hand,
  color,
  animated = false,
}: {
  readonly hand: Hand;
  readonly color: string;
  readonly animated?: boolean;
}) {
  const id = useId();
  const shape = outlinePath(HANDS[hand].outline);
  const isLight = isLightColor(color);
  const names = animated ? HAND_NAMES : [hand];
  const details = (name: Hand) => ({
    "data-hand": name,
    style: name === hand ? undefined : { display: "none" },
  });
  return (
    <svg
      aria-hidden
      width={1}
      height={1}
      className="absolute top-0 left-0 overflow-visible"
      style={{ "--bot-hand": color, filter: animated ? SHADOW : undefined } as CSSProperties}
    >
      <g data-hand-pose transform={handTransform(HANDS[hand].tip)}>
        {isLight ? (
          <g fill={INK} stroke={INK} strokeWidth={11.5} strokeLinejoin="round">
            {names.map((name) => (
              <g key={name} {...details(name)}>
                <HandToolOutline hand={name} />
              </g>
            ))}
            <path data-hand-shape d={shape} />
          </g>
        ) : null}
        {names.map((name) => (
          <g key={name} {...details(name)}>
            <g fill={WHITE} stroke={WHITE} strokeWidth={8} strokeLinejoin="round">
              <HandToolOutline hand={name} />
            </g>
            {name === "write" ? <Keyboard id={`${id}-caret`} isLight={isLight} /> : null}
          </g>
        ))}
        <path
          data-hand-shape
          d={shape}
          stroke={WHITE}
          strokeWidth={8}
          strokeLinejoin="round"
          style={{ fill: darker(20), paintOrder: "stroke" }}
        />
        <Volume id={`${id}-hand`} path={shape} isHand />
        {names.map((name) => (
          <g key={name} {...details(name)} fill="none" strokeLinecap="round">
            {name === "draw" ? <Pen id={`${id}-hand`} /> : null}
            {FOLDS[name]?.map((fold) => (
              <path key={fold} d={fold} strokeWidth={2.2} style={{ stroke: darker(40) }} />
            ))}
            <path d={SHINES[name]} stroke={WHITE} strokeOpacity={0.6} strokeWidth={2.8} />
            {name === "move" ? (
              <path
                d={MOVE_CROSS}
                transform="translate(53 61)"
                stroke={INK}
                strokeWidth={3.6}
                strokeLinejoin="round"
              />
            ) : null}
            {name === "think"
              ? THOUGHTS.map((x) => (
                  <circle key={x} data-hand-thought cx={x} cy={54} r={5.6} fill={INK} />
                ))
              : null}
          </g>
        ))}
      </g>
    </svg>
  );
}

/** The lit side, which leaves the shade below it at the bottom right. */
function Volume({
  id,
  path,
  isHand = false,
}: {
  readonly id: string;
  readonly path: string;
  readonly isHand?: boolean;
}) {
  const shape = isHand ? { "data-hand-shape": true } : {};
  return (
    <>
      {/* Its id is this cursor's own: with a shared one, a second bot loses its color. */}
      <clipPath id={id}>
        <path {...shape} d={path} />
      </clipPath>
      <g clipPath={`url(#${id})`}>
        <path {...shape} d={path} transform="translate(-2.2 -3)" style={{ fill: COLOR }} />
      </g>
    </>
  );
}

/** The outline of what the hand holds. */
function HandToolOutline({ hand }: { readonly hand: Hand }) {
  if (hand === "draw") {
    return (
      <g transform={PEN_PLACE}>
        <path d={PEN_BODY + PEN_NIB} />
      </g>
    );
  }
  return hand === "write" ? (
    <>
      <rect x={-6} y={-24} width={120} height={60} rx={11} />
      <path d={CARET_PATH} transform={CARET_PLACE} />
    </>
  ) : null;
}

function Pen({ id }: { readonly id: string }) {
  return (
    <>
      <g transform={PEN_PLACE}>
        <path d={PEN_BODY} fill={PEN_COLOR} />
        <path d="M29 -3.5 H114" stroke={WHITE} strokeOpacity={0.28} strokeWidth={1.8} />
        <path d={PEN_NIB} fill={INK} />
        <path d="M3 0 H14" stroke={WHITE} strokeWidth={1.4} strokeLinecap="butt" />
        <circle cx={15.6} r={2.2} fill={WHITE} />
        <path d="M22.5 -6.3 h4.5 v12.6 h-4.5z" fill={PEN_RING} />
      </g>
      <g clipPath={`url(#${id})`}>
        {FINGER_PATHS.map((finger) => (
          <path key={finger} d={finger} style={{ fill: COLOR }} />
        ))}
      </g>
    </>
  );
}

function Keyboard({ id, isLight }: { readonly id: string; readonly isLight: boolean }) {
  return (
    <>
      <rect x={-6} y={-24} width={120} height={60} rx={11} style={{ fill: darker(55) }} />
      <rect x={-6} y={-24} width={120} height={56} rx={10} style={{ fill: darker(40) }} />
      {KEYS.map(({ x, y, finger }) => (
        <g key={`${x} ${y}`} transform={`translate(${x} ${y})`} data-hand-key={finger ?? undefined}>
          {/* Finger 1 is down in the still drawing. */}
          <g data-hand-key-up visibility={finger === 1 ? "hidden" : undefined}>
            <rect width={KEY_WIDTH} height={22.4} rx={3.5} style={{ fill: lighter(45) }} />
            <rect width={KEY_WIDTH} height={19.4} rx={3.5} style={{ fill: lighter(86) }} />
          </g>
          {finger === null ? null : (
            <rect
              data-hand-key-down
              y={2.5}
              width={KEY_WIDTH}
              height={20.4}
              rx={3.5}
              visibility={finger === 1 ? undefined : "hidden"}
              style={{ fill: isLight ? darker(20) : COLOR }}
            />
          )}
        </g>
      ))}
      <g transform={CARET_PLACE}>
        <path d={CARET_PATH} style={{ fill: darker(20) }} />
        <Volume id={id} path={CARET_PATH} />
        <path
          d="M35 4.6Q39 4 43 5"
          fill="none"
          stroke={WHITE}
          strokeOpacity={0.6}
          strokeWidth={2.8}
          strokeLinecap="round"
        />
      </g>
    </>
  );
}
