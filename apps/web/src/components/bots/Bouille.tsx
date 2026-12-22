import { useEffect, useId, useRef, useState } from "react";

import type { BouilleNode } from "@yunoo/client-runtime/bouille/engine";

import { bouilleEngine, domNode } from "./bouilleEngine";
import {
  ACCESSORY_SHAPES,
  BADGE_CIRCLE,
  BADGE_COUNT,
  BADGE_CUTOUT,
  BADGE_SYMBOLS,
  BADGES,
  badgeCount,
  BODY,
  BOUILLE_ACCESSORIES,
  BOUILLE_STATES,
  type BouilleAccessory,
  type BouilleShape,
  type BouilleState,
  CHEEK,
  CHEEK_OPACITY,
  CHEEKS,
  CLOSED_EYE_STROKE,
  closedEyePath,
  desaturate,
  EYE_OPEN,
  EYE_SHAPES,
  EYES,
  INK,
  shapeKey,
  SYMBOL_MIN_SIZE,
  TEAR,
} from "@yunoo/client-runtime/bouille/drawing";

export { BOUILLE_ACCESSORIES, BOUILLE_STATES, type BouilleAccessory, type BouilleState };

function Shapes(props: { shapes: ReadonlyArray<BouilleShape> }) {
  return props.shapes.map((shape) => {
    switch (shape.tag) {
      case "path":
        return <path key={shapeKey(shape)} {...shape.props} />;
      case "circle":
        return <circle key={shapeKey(shape)} {...shape.props} />;
      case "rect":
        return <rect key={shapeKey(shape)} {...shape.props} />;
      case "ellipse":
        return <ellipse key={shapeKey(shape)} {...shape.props} />;
    }
  });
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
  return domNode({
    root: svg,
    body,
    eyes,
    eyeL,
    eyeR,
    cheeks: all("cheek"),
    open: all("open"),
    joy: all("joy"),
  });
};

/**
 * Flat drawing of a bot's face. `bouilleEngine` animates it through its `data-part` groups; with
 * `prefers-reduced-motion` it draws the same still picture.
 */
export function Bouille(props: BouilleProps) {
  // The badge pops in when the state changes to a shown one; a bouille appears in its state as is.
  const [shown, setShown] = useState(props.state);
  const [pop, setPop] = useState(false);
  if (shown !== props.state) {
    setShown(props.state);
    setPop(props.state !== "idle");
  }
  // The "done" face has no open/joy parts: remount so the engine looks its parts up again.
  return <BouilleFace key={props.state === "done" ? "closed" : "open"} {...props} pop={pop} />;
}

type BouilleProps = {
  color: string;
  accessory: BouilleAccessory;
  state: BouilleState;
  size: number;
  /** Decisions waiting on the user: a waiting badge shows this number instead of its "?". */
  count?: number;
  className?: string;
  /** Draws the picture without arming the engine: no gaze, blink or breathing. */
  still?: boolean;
};

const BADGE_ORIGIN = {
  transformBox: "view-box",
  transformOrigin: `${BADGE_CIRCLE.cx}px ${BADGE_CIRCLE.cy}px`,
} as const;

function BouilleFace(props: BouilleProps & { pop: boolean }) {
  const uid = useId();
  const { state } = props;
  const shape = EYE_SHAPES[state];
  const color = state === "error" ? desaturate(props.color, 0.45) : props.color;
  const closed = state === "done";
  const ref = useRef<SVGSVGElement>(null);
  const { size, still } = props;
  const badged = state !== "idle";
  const count = badgeCount(state, props.count);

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
      {badged ? (
        <mask id={`${uid}-cut`} maskUnits="userSpaceOnUse" {...BADGE_CUTOUT.area}>
          <rect {...BADGE_CUTOUT.area} fill="#fff" />
          <circle {...BADGE_CUTOUT.circle} fill="#000" />
        </mask>
      ) : null}
      {/* The mask sits outside the animated body so the gap stays round the badge. */}
      <g mask={badged ? `url(#${uid}-cut)` : undefined}>
        <g data-part="body">
          <path d={BODY} fill={color} />
          <g id={`${uid}-eyes`} data-part="eyes">
            {EYES.map(({ side, x }) => (
              <g key={side} id={`${uid}-eye-${side}`} data-part={`eye-${side}`} style={PART}>
                {closed ? (
                  <path d={closedEyePath(x)} fill="none" {...CLOSED_EYE_STROKE} />
                ) : (
                  <>
                    <g
                      data-part="open"
                      transform={`translate(${x} ${55 + shape.lift}) scale(1 ${shape.scaleY})`}
                    >
                      <ellipse rx={EYE_OPEN.rx} ry={EYE_OPEN.ry} fill={INK} />
                      <circle {...EYE_OPEN.glint} fill="#fff" />
                    </g>
                    <path
                      data-part="joy"
                      opacity="0"
                      d={closedEyePath(x)}
                      fill="none"
                      {...CLOSED_EYE_STROKE}
                    />
                  </>
                )}
              </g>
            ))}
          </g>
          {CHEEKS.map((cheek) => (
            <ellipse
              key={cheek.cx}
              data-part="cheek"
              style={PART}
              {...cheek}
              fill={CHEEK}
              opacity={CHEEK_OPACITY}
            />
          ))}
          <Shapes shapes={ACCESSORY_SHAPES[props.accessory]} />
          {state === "error" ? <Shapes shapes={[TEAR]} /> : null}
        </g>
      </g>
      {state === "idle" ? null : (
        // Keyed on the state so a new state replays the pop (index.css, off with reduced motion).
        <g
          key={state}
          data-testid="bouille-badge"
          data-pop={props.pop ? "" : undefined}
          className="bouille-badge"
          style={BADGE_ORIGIN}
        >
          <circle {...BADGE_CIRCLE} fill={BADGES[state]} />
          {size < SYMBOL_MIN_SIZE ? null : count === null ? (
            <Shapes shapes={BADGE_SYMBOLS[state]} />
          ) : (
            <text {...BADGE_COUNT}>{count}</text>
          )}
        </g>
      )}
    </svg>
  );
}
