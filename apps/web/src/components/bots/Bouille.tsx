import { useId } from "react";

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
const toHex = (c: ReadonlyArray<number>) =>
  `#${c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;

/** f > 0 lightens towards white, f < 0 darkens towards black. */
const shade = (hex: string, f: number) =>
  toHex(channels(hex).map((v) => (f >= 0 ? v + (255 - v) * f : v * (1 + f))));

const desaturate = (hex: string, amount: number) => {
  const c = channels(hex);
  const grey = c[0]! * 0.3 + c[1]! * 0.59 + c[2]! * 0.11;
  return toHex(c.map((v) => v + (grey - v) * amount));
};

const EYES = [
  { side: "l", x: 37, y: 54 },
  { side: "r", x: 63, y: 54 },
] as const;

const BADGES = {
  working: "#3fcf8e",
  waiting: "#f5b83d",
  done: "#8ab4ff",
  error: "#ff5d5d",
} as const;

// Per-state face: brow rotation (degrees, mirrored on the right) and lift, pupil offset.
const FACES = {
  idle: { browTilt: 0, browLift: 0, pupil: [0, 0] },
  working: { browTilt: 14, browLift: 1.6, pupil: [0, 1.5] },
  waiting: { browTilt: 0, browLift: -2.6, pupil: [0, -3.3] },
  done: { browTilt: 0, browLift: -1.6, pupil: [0, 0] },
  error: { browTilt: -16, browLift: 0, pupil: [0, 2] },
} as const satisfies Record<
  BouilleState,
  { browTilt: number; browLift: number; pupil: readonly [number, number] }
>;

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

/**
 * Static drawing of a bot's face. It animates nothing: an engine moves the parts it needs by
 * their ids (`<id>-eye-l`, `-pupil-l`, `-lid-l`, `-brow-l`, and the `r` twins).
 */
export function Bouille(props: {
  color: string;
  accessory: BouilleAccessory;
  state: BouilleState;
  size: number;
  className?: string;
}) {
  const uid = useId();
  const { state } = props;
  const face = FACES[state];
  const color = state === "error" ? desaturate(props.color, 0.45) : props.color;
  const ink = shade(color, -0.62);
  const closed = state === "done";
  const gradient = `${uid}-body`;

  return (
    <svg
      viewBox="0 0 100 100"
      width={props.size}
      height={props.size}
      className={props.className}
      overflow="visible"
      aria-hidden
      data-state={state}
    >
      <defs>
        <radialGradient id={gradient} cx=".36" cy=".3" r=".85">
          <stop offset="0" stopColor={shade(color, 0.38)} />
          <stop offset=".55" stopColor={color} />
          <stop offset="1" stopColor={shade(color, -0.34)} />
        </radialGradient>
      </defs>
      <ellipse cx="50" cy="95" rx="30" ry="3.6" fill="#000" opacity=".35" />
      <path
        fill={`url(#${gradient})`}
        d="M50 16 C77 16 92 36 92 58 C92 80 74 91 50 91 C26 91 8 80 8 58 C8 36 23 16 50 16 Z"
      />
      <ellipse
        cx="31"
        cy="30"
        rx="10"
        ry="5"
        transform="rotate(-32 31 30)"
        fill="#fff"
        opacity=".28"
      />
      {EYES.map(({ side, x, y }) => {
        const sign = side === "l" ? 1 : -1;
        const tilt = state === "error" ? -face.browTilt * sign : face.browTilt * sign;
        return (
          <g key={side}>
            <g
              id={`${uid}-eye-${side}`}
              transform={`translate(${x} ${y})${state === "error" ? ` rotate(${14 * -sign})` : ""}`}
            >
              {closed ? null : <ellipse rx="8.2" ry="9.6" fill="#fbf8f2" />}
              <g
                id={`${uid}-pupil-${side}`}
                transform={`translate(${face.pupil[0]} ${face.pupil[1]})`}
              >
                {closed ? null : (
                  <>
                    <ellipse rx="4.5" ry="5.8" fill="#151515" />
                    <circle cx="-1.5" cy="-2.2" r="1.4" fill="#fff" />
                  </>
                )}
              </g>
              <ellipse
                id={`${uid}-lid-${side}`}
                rx="8.4"
                ry="9.8"
                fill={color}
                transform={`scale(1 ${closed ? 1 : 0})`}
              />
              {closed ? (
                <path
                  d="M-5 2 Q0 -6 5 2"
                  fill="none"
                  stroke="#151515"
                  strokeWidth="2.6"
                  strokeLinecap="round"
                />
              ) : null}
            </g>
            <path
              id={`${uid}-brow-${side}`}
              d={`M${x - 6} ${y - 14} Q${x} ${y - 17} ${x + 6} ${y - 14}`}
              transform={`translate(0 ${face.browLift}) rotate(${tilt} ${x} ${y - 15})`}
              fill="none"
              stroke={ink}
              strokeWidth="2.6"
              strokeLinecap="round"
            />
          </g>
        );
      })}
      <ellipse cx="23" cy="69" rx="5.2" ry="3" fill="#ff8fb1" opacity={closed ? 0.9 : 0.5} />
      <ellipse cx="77" cy="69" rx="5.2" ry="3" fill="#ff8fb1" opacity={closed ? 0.9 : 0.5} />
      <Accessory accessory={props.accessory} />
      {state === "error" ? (
        <path d="M86 34 C89 39 90 42 87.5 44 C85 45.5 82.5 43 84 39 Z" fill="#9fd8ff" />
      ) : null}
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
