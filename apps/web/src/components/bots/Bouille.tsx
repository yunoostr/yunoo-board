import { type ReactNode, useId, useLayoutEffect, useRef, useState } from "react";

import { cn } from "~/lib/utils";

import type { BouilleNode } from "@yunoo/client-runtime/bouille/engine";

import { bouilleEngine, type BouilleParts, domNode } from "./bouilleEngine";
import {
  BADGE_CIRCLE,
  BADGE_COUNT,
  BADGE_CUTOUT,
  BADGE_SYMBOLS,
  BADGES,
  badgeCount,
  BOUILLE_ACCESSORIES,
  BOUILLE_STATES,
  type BouilleAccessory,
  type BouilleShape,
  type BouilleState,
  INK,
  shapeKey,
  SYMBOL_MIN_SIZE,
} from "@yunoo/client-runtime/bouille/drawing";
import {
  drawFigure,
  type Figure,
  FIGURE_BROW_STROKE,
  FIGURE_EYE,
  FIGURE_GLEAM_STROKE,
  FIGURE_SHUT_EYE_STROKE,
  figureBadge,
  restingBody,
} from "@yunoo/client-runtime/bouille/figure";
import type { BouilleForm } from "@yunoo/client-runtime/bouille/forms";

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

export const bouilleParts = (
  svg: SVGSVGElement,
  figure: Pick<BouilleParts, "figure"> = {},
): BouilleNode | null => {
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
    ...figure,
  });
};

const figureParts = (
  svg: SVGSVGElement,
  form: BouilleForm,
  accessoryAnchor: "eyes" | "head",
  accessoryTurn: number,
): Pick<BouilleParts, "figure"> => {
  const one = (name: string) => svg.querySelector<SVGElement>(`[data-part="${name}"]`);
  const shadow = one("shadow");
  const light = one("light");
  const face = one("face");
  const accessory = one("accessory");
  if (!shadow || !light || !face || !accessory) return {};
  const gleam = one("gleam");
  return {
    figure: { form, shadow, light, gleam, face, accessory, accessoryAnchor, accessoryTurn },
  };
};

/** The badge pops in when the state changes to a shown one; a picture appears in its state as is. */
function useBadgePop(state: BouilleState) {
  const [shown, setShown] = useState(state);
  const [pop, setPop] = useState(false);
  if (shown !== state) {
    setShown(state);
    setPop(state !== "idle");
  }
  return pop;
}

/** The status badge in the bouille's 100-unit box; nothing while idle. */
function BadgeMark(props: {
  state: BouilleState;
  size: number;
  count: number | undefined;
  pop: boolean;
}) {
  const { state } = props;
  if (state === "idle") return null;
  const count = badgeCount(state, props.count);
  return (
    // Keyed on the state so a new state replays the pop (index.css, off with reduced motion).
    <g
      key={state}
      data-testid="bouille-badge"
      data-pop={props.pop ? "" : undefined}
      className="bouille-badge"
      style={BADGE_ORIGIN}
    >
      <circle {...BADGE_CIRCLE} fill={BADGES[state]} />
      {props.size < SYMBOL_MIN_SIZE ? null : count === null ? (
        <Shapes shapes={BADGE_SYMBOLS[state]} />
      ) : (
        <text {...BADGE_COUNT}>{count}</text>
      )}
    </g>
  );
}

/**
 * An uploaded photo (`children`) with the same status badge as a bouille: the photo is cut around
 * the badge by a CSS mask, so the page shows through as it does around a bouille's badge.
 */
export function BadgedPicture(props: {
  state: BouilleState;
  size: number;
  count?: number;
  className?: string;
  children: ReactNode;
}) {
  const { state, size } = props;
  const pop = useBadgePop(state);
  const badge = figureBadge(size);
  const { cx, cy, r } = badge.cutout;
  const cut =
    state === "idle"
      ? undefined
      : `radial-gradient(circle at ${cx}% ${cy}%, transparent ${(r * size) / 100}px, #000 ${(r * size) / 100 + 0.5}px)`;
  return (
    <span
      className={cn("relative inline-flex shrink-0", props.className)}
      style={{ width: size, height: size }}
    >
      <span className="flex size-full" style={{ maskImage: cut, WebkitMaskImage: cut }}>
        {props.children}
      </span>
      {state === "idle" ? null : (
        <svg
          viewBox="0 0 100 100"
          width={size}
          height={size}
          overflow="visible"
          aria-hidden
          className="pointer-events-none absolute inset-0"
        >
          <g transform={badge.transform}>
            <BadgeMark state={state} size={size} count={props.count} pop={pop} />
          </g>
        </svg>
      )}
    </span>
  );
}

type BouilleProps = {
  color: string;
  accessory: BouilleAccessory;
  /** Round when left out. */
  shape?: BouilleForm;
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

/** The same few accessories fill every list: each drawing's elements are made once. */
const accessoryElements = new WeakMap<Figure, { behind: ReactNode; front: ReactNode }>();

const accessoryOf = (figure: Figure) => {
  const known = accessoryElements.get(figure);
  if (known) return known;
  const drawing = figure.accessory;
  const elements = {
    behind: drawing ? <Shapes shapes={drawing.behind} /> : null,
    front: drawing?.objects.map((object) => (
      <g key={object.transform ?? "plain"} transform={object.transform}>
        {object.rim ? (
          <g
            fill={figure.rim}
            stroke={figure.rim}
            strokeWidth={object.rim.width}
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <Shapes shapes={object.rim.shapes} />
          </g>
        ) : null}
        <Shapes shapes={object.shapes} />
      </g>
    )),
  };
  accessoryElements.set(figure, elements);
  return elements;
};

/**
 * A bot's sculpted figure. `bouilleEngine` animates it through its `data-part` elements; with
 * `prefers-reduced-motion` each state is a still pose.
 */
export function Bouille(props: BouilleProps) {
  const pop = useBadgePop(props.state);
  const { state, size, shape: form = "round", accessory } = props;
  const figure = drawFigure({ form, color: props.color, accessory, state, size });
  const anchor = figure.accessory?.anchor ?? "eyes";
  const turn = figure.accessory?.turn ?? 0;
  return (
    // The engine looks the parts up once: a figure with other parts mounts again.
    <BouilleFigure
      key={`${form} ${anchor} ${turn} ${figure.gleam}`}
      {...props}
      form={form}
      figure={figure}
      anchor={anchor}
      turn={turn}
      pop={pop}
    />
  );
}

function BouilleFigure(
  props: BouilleProps & {
    form: BouilleForm;
    figure: Figure;
    anchor: "eyes" | "head";
    turn: number;
    pop: boolean;
  },
) {
  const uid = useId();
  const { state, size, still, form, figure, anchor, turn } = props;
  const body = restingBody(form, state);
  const worn = accessoryOf(figure);
  const badge = figureBadge(size);
  const closed = state === "done";
  const badged = state !== "idle";
  const ref = useRef<SVGSVGElement>(null);

  // Both run before the paint: a new state would otherwise show its final pose for one frame.
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the engine's loop, pointer and observer are external systems
  useLayoutEffect(() => {
    const svg = still ? null : ref.current;
    const node = svg && bouilleParts(svg, figureParts(svg, form, anchor, turn));
    return node ? bouilleEngine.track(node) : undefined;
  }, [still, form, anchor, turn]);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- pushes the props to the engine, after the effect above
  useLayoutEffect(() => {
    if (!still && ref.current) bouilleEngine.update({ root: ref.current }, { size, state });
  }, [still, size, state]);

  return (
    <svg
      ref={ref}
      viewBox="0 0 100 100"
      width={size}
      height={size}
      className={props.className}
      overflow="visible"
      aria-hidden
      data-state={state}
      style={{ transformOrigin: "50% 91%" }}
    >
      {badged ? (
        <mask id={`${uid}-cut`} maskUnits="userSpaceOnUse" {...BADGE_CUTOUT.area}>
          <rect {...BADGE_CUTOUT.area} fill="#fff" />
          <circle {...badge.cutout} fill="#000" />
        </mask>
      ) : null}
      {/* The mask sits outside the animated body so the gap stays round the badge. */}
      <g mask={badged ? `url(#${uid}-cut)` : undefined}>
        <g data-part="body">
          <path
            data-part="shadow"
            d={body.shadow}
            fill={figure.shade}
            {...(figure.edge === null ? {} : { stroke: figure.edge, strokeWidth: 2.6 })}
          />
          <path data-part="light" d={body.light} fill={figure.color} />
          {figure.gleam ? (
            <path data-part="gleam" d={body.gleam} fill="none" {...FIGURE_GLEAM_STROKE} />
          ) : null}
          <g data-part="face">
            {worn.behind}
            {figure.cheeks.map((cheek) => (
              <ellipse
                key={cheek.cx}
                data-part="cheek"
                style={PART}
                {...cheek}
                fill={figure.blush}
              />
            ))}
            <g data-part="eyes">
              {figure.eyes.map((eye) => (
                <g key={eye.side} data-part={`eye-${eye.side}`} style={PART}>
                  {closed && still ? null : (
                    <g data-part="open" transform={eye.open} opacity={closed ? 0 : undefined}>
                      <ellipse rx={FIGURE_EYE.rx} ry={FIGURE_EYE.ry} fill={INK} />
                      <circle {...FIGURE_EYE.glint} fill="#fff" />
                    </g>
                  )}
                  {closed || !still ? (
                    <path
                      data-part="joy"
                      opacity={closed ? undefined : 0}
                      d={eye.shut}
                      fill="none"
                      {...FIGURE_SHUT_EYE_STROKE}
                    />
                  ) : null}
                </g>
              ))}
              {figure.brows ? <path d={figure.brows} fill="none" {...FIGURE_BROW_STROKE} /> : null}
            </g>
          </g>
          <g data-part="accessory">{worn.front}</g>
          {figure.tear ? <path d={figure.tear} fill="#9fd8ff" /> : null}
        </g>
      </g>
      {badged ? (
        <g transform={badge.transform}>
          <BadgeMark state={state} size={size} count={props.count} pop={props.pop} />
        </g>
      ) : null}
    </svg>
  );
}
