import { useEffect, useId, useRef } from "react";

import { type BouilleNode, bouilleEngine } from "./bouilleEngine";

export const BOUILLE_ACCESSORIES = [
  "headphones",
  "glasses",
  "hardhat",
  "beret",
  "magnifier",
] as const;
export type BouilleAccessory = (typeof BOUILLE_ACCESSORIES)[number];

export const BOUILLE_STATES = ["idle", "working", "waiting", "done", "error"] as const;
export type BouilleState = (typeof BOUILLE_STATES)[number];

/** Under this size the badge keeps its colour but loses its symbol. */
const SYMBOL_MIN_SIZE = 32;

const channels = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));

const desaturate = (hex: string, amount: number) => {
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

const BODY = "M50 16 C77 16 92 36 92 58 C92 80 74 91 50 91 C26 91 8 80 8 58 C8 36 23 16 50 16 Z";
const INK = "#121318";
const CHEEK = "#ff8fb1";

/** The accessory drops out below this size, as in the brand mockup. */
const ACCESSORY_MIN_SIZE = 28;

const EYES = [
  { side: "l", x: 37 },
  { side: "r", x: 63 },
] as const;

const BADGES = {
  working: "#3fcf8e",
  waiting: "#f5b83d",
  done: "#8ab4ff",
  error: "#ff5d5d",
} as const;

// Emotion lives in the eyes: a vertical scale and a lift of the whole pair.
const EYE_SHAPES = {
  idle: { scaleY: 1, lift: 0 },
  working: { scaleY: 0.72, lift: 1.5 },
  waiting: { scaleY: 1.12, lift: -2.5 },
  done: { scaleY: 1, lift: 0 },
  error: { scaleY: 0.6, lift: 2 },
} as const satisfies Record<BouilleState, { scaleY: number; lift: number }>;

function Accessory(props: { accessory: BouilleAccessory }) {
  switch (props.accessory) {
    case "headphones":
      return (
        <>
          <path
            d="M13 58 Q13 13 50 13 Q87 13 87 58"
            fill="none"
            stroke="#1d1d22"
            strokeWidth="5"
            strokeLinecap="round"
          />
          <rect
            x="4"
            y="48"
            width="13"
            height="21"
            rx="6.5"
            fill="#2c2c33"
            stroke="#fff"
            strokeOpacity=".35"
            strokeWidth=".8"
          />
          <rect
            x="83"
            y="48"
            width="13"
            height="21"
            rx="6.5"
            fill="#2c2c33"
            stroke="#fff"
            strokeOpacity=".35"
            strokeWidth=".8"
          />
        </>
      );
    case "glasses":
      return (
        <>
          <g fill="#ffffff" fillOpacity=".08" stroke="#141418" strokeWidth="2.6">
            <circle cx="37" cy="54" r="12" />
            <circle cx="63" cy="54" r="12" />
          </g>
          <path d="M48 52 Q50 50 52 52" fill="none" stroke="#141418" strokeWidth="2.6" />
        </>
      );
    case "hardhat":
      return (
        <>
          <path d="M19 31 Q21 7 50 7 Q79 7 81 31 Z" fill="#f5c542" />
          <rect x="13" y="27" width="74" height="7.5" rx="3.75" fill="#dfab22" />
          <rect x="46.5" y="7.5" width="7" height="21" rx="3" fill="#e8b628" />
        </>
      );
    case "beret":
      return (
        <>
          <ellipse
            cx="45"
            cy="19"
            rx="27"
            ry="8.5"
            transform="rotate(-12 45 19)"
            fill="#24242c"
            stroke="#fff"
            strokeOpacity=".35"
            strokeWidth=".8"
          />
          <circle
            cx="40"
            cy="9.5"
            r="3.2"
            fill="#24242c"
            stroke="#fff"
            strokeOpacity=".35"
            strokeWidth=".8"
          />
        </>
      );
    case "magnifier":
      return (
        <>
          <path d="M80 80 L92 92" stroke="#141418" strokeWidth="4" strokeLinecap="round" />
          <circle
            cx="73"
            cy="73"
            r="10"
            fill="#ffffff"
            fillOpacity=".25"
            stroke="#141418"
            strokeWidth="3"
          />
        </>
      );
  }
}

function BadgeSymbol(props: { state: Exclude<BouilleState, "idle"> }) {
  const stroke = {
    fill: "none",
    stroke: "#111",
    strokeWidth: 2.2,
    strokeLinecap: "round",
    strokeLinejoin: "round",
  } as const;
  switch (props.state) {
    case "working":
      return (
        <g fill="#111">
          <circle cx="80" cy="14" r="1.7" />
          <circle cx="86" cy="14" r="1.7" />
          <circle cx="92" cy="14" r="1.7" />
        </g>
      );
    case "waiting":
      return (
        <>
          <path
            d="M82.4 11.2 Q82.6 7.6 86 7.6 Q89.6 7.6 89.4 10.8 Q89.2 12.6 86 14 L86 15.6"
            {...stroke}
          />
          <circle cx="86" cy="19" r="1.3" fill="#111" />
        </>
      );
    case "done":
      return <path d="M81 14 L84.8 18 L91.4 10" {...stroke} />;
    case "error":
      return (
        <>
          <path d="M86 8 L86 14.6" {...stroke} />
          <circle cx="86" cy="18.6" r="1.4" fill="#111" />
        </>
      );
  }
}

const PART = { transformBox: "fill-box", transformOrigin: "center" } as const;

export const bouilleParts = (svg: SVGSVGElement): BouilleNode | null => {
  const one = (name: string) => svg.querySelector<SVGElement>(`[data-part="${name}"]`);
  const all = (name: string) => [...svg.querySelectorAll<SVGElement>(`[data-part="${name}"]`)];
  const body = one("body");
  const eyes = one("eyes");
  const eyeL = one("eye-l");
  const eyeR = one("eye-r");
  if (!body || !eyes || !eyeL || !eyeR) return null;
  return {
    root: svg,
    body,
    eyes,
    eyeL,
    eyeR,
    cheeks: all("cheek"),
    open: all("open"),
    joy: all("joy"),
  };
};

/**
 * Flat drawing of a bot's face. `bouilleEngine` animates it through its `data-part` groups; with
 * `prefers-reduced-motion` it draws the same still picture.
 */
export function Bouille(props: BouilleProps) {
  // The "done" face has no open/joy parts: remount so the engine looks its parts up again.
  return <BouilleFace key={props.state === "done" ? "closed" : "open"} {...props} />;
}

type BouilleProps = {
  color: string;
  accessory: BouilleAccessory;
  state: BouilleState;
  size: number;
  className?: string;
  /** Draws the picture without arming the engine: no gaze, blink or breathing. */
  still?: boolean;
};

function BouilleFace(props: BouilleProps) {
  const uid = useId();
  const { state } = props;
  const shape = EYE_SHAPES[state];
  const color = state === "error" ? desaturate(props.color, 0.45) : props.color;
  const closed = state === "done";
  const ref = useRef<SVGSVGElement>(null);
  const { size, still } = props;

  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the engine's loop, pointer and observer are external systems
  useEffect(() => {
    const node = !still && ref.current && bouilleParts(ref.current);
    return node ? bouilleEngine.track(node) : undefined;
  }, [still]);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- pushes the props to the engine, after the effect above
  useEffect(() => {
    const node = !still && ref.current && bouilleParts(ref.current);
    if (node) bouilleEngine.update(node, { size, state });
  }, [still, size, state]);

  return (
    <svg
      ref={ref}
      viewBox="0 0 100 100"
      width={props.size}
      height={props.size}
      className={props.className}
      overflow="visible"
      aria-hidden
      data-state={state}
      style={{ transformOrigin: "50% 85%" }}
    >
      <g data-part="body">
        <path d={BODY} fill={color} />
        <g id={`${uid}-eyes`} data-part="eyes">
          {EYES.map(({ side, x }) => (
            <g key={side} id={`${uid}-eye-${side}`} data-part={`eye-${side}`} style={PART}>
              {closed ? (
                <path
                  d={`M${x - 5.5} 57 Q${x} 49 ${x + 5.5} 57`}
                  fill="none"
                  stroke={INK}
                  strokeWidth="3.2"
                  strokeLinecap="round"
                />
              ) : (
                <>
                  <g
                    data-part="open"
                    transform={`translate(${x} ${55 + shape.lift}) scale(1 ${shape.scaleY})`}
                  >
                    <ellipse rx="5.7" ry="8.4" fill={INK} />
                    <circle cx="-1.8" cy="-3.3" r="1.7" fill="#fff" />
                  </g>
                  <path
                    data-part="joy"
                    opacity="0"
                    d={`M${x - 5.5} 57 Q${x} 49 ${x + 5.5} 57`}
                    fill="none"
                    stroke={INK}
                    strokeWidth="3.2"
                    strokeLinecap="round"
                  />
                </>
              )}
            </g>
          ))}
        </g>
        <ellipse
          data-part="cheek"
          style={PART}
          cx="23"
          cy="70"
          rx="4.5"
          ry="2.5"
          fill={CHEEK}
          opacity=".9"
        />
        <ellipse
          data-part="cheek"
          style={PART}
          cx="77"
          cy="70"
          rx="4.5"
          ry="2.5"
          fill={CHEEK}
          opacity=".9"
        />
        {props.size >= ACCESSORY_MIN_SIZE ? <Accessory accessory={props.accessory} /> : null}
        {state === "error" ? (
          <path d="M86 34 C89 39 90 42 87.5 44 C85 45.5 82.5 43 84 39 Z" fill="#9fd8ff" />
        ) : null}
      </g>
      {state === "idle" ? null : (
        <g data-testid="bouille-badge">
          <circle
            cx="86"
            cy="14"
            r="12"
            fill={BADGES[state]}
            stroke="#111"
            strokeOpacity=".45"
            strokeWidth="2"
          />
          {props.size >= SYMBOL_MIN_SIZE ? <BadgeSymbol state={state} /> : null}
        </g>
      )}
    </svg>
  );
}
