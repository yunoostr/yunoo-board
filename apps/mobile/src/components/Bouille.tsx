import {
  BADGE_CIRCLE,
  BADGE_COUNT,
  BADGE_CUTOUT,
  BADGE_SYMBOLS,
  BADGES,
  badgeCount,
  type BouilleAccessory,
  type BouilleShape,
  type BouilleState,
  INK,
  shapeKey,
  SYMBOL_MIN_SIZE,
} from "@yunoo/client-runtime/bouille/drawing";
import { type BouillePose, REST_POSE } from "@yunoo/client-runtime/bouille/engine";
import {
  drawFigure,
  type Figure,
  FIGURE_BROW_STROKE,
  FIGURE_EYE,
  FIGURE_GLEAM_STROKE,
  FIGURE_SHUT_EYE_STROKE,
  figureBadge,
  LARGE_SIZE,
  restingBody,
} from "@yunoo/client-runtime/bouille/figure";
import type { BouilleForm } from "@yunoo/client-runtime/bouille/forms";
import {
  type ComponentType,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useState,
} from "react";
import { Pressable, View } from "react-native";
import Animated, {
  Easing,
  ReduceMotion,
  type SharedValue,
  useAnimatedProps,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import Svg, {
  Circle,
  ClipPath,
  Defs,
  Ellipse,
  G,
  type GProps,
  Image as SvgImage,
  Mask,
  Path,
  Rect,
  Text,
} from "react-native-svg";

import { useBadgePop } from "./badgePop";
import { type BouilleBend, createNativeBouille, type Matrix } from "./bouilleEngine";

// `matrix` is the native prop that every transform prop of a group ends up in; the typings omit it,
// and a worklet cannot go through the JS side that derives it.
const AnimatedG = Animated.createAnimatedComponent(
  G as ComponentType<GProps & { matrix?: Matrix }>,
);
const AnimatedPath = Animated.createAnimatedComponent(Path);

function Shapes(props: { shapes: ReadonlyArray<BouilleShape> }) {
  return props.shapes.map((shape) => {
    switch (shape.tag) {
      case "path":
        return <Path key={shapeKey(shape)} {...shape.props} />;
      case "circle":
        return <Circle key={shapeKey(shape)} {...shape.props} />;
      case "rect":
        return <Rect key={shapeKey(shape)} {...shape.props} />;
      case "ellipse":
        return <Ellipse key={shapeKey(shape)} {...shape.props} />;
    }
  });
}

const BADGE_POP = {
  duration: 300,
  easing: Easing.bezier(0.3, 1.5, 0.5, 1),
  // Jumps to the end with the system's reduced motion on.
  reduceMotion: ReduceMotion.System,
};

/**
 * The status badge; nothing while idle. A change to a shown state pops it in (scale 0.4 to 1 with
 * an overshoot).
 */
function Badge(props: {
  identity: string;
  state: BouilleState;
  size: number;
  count: number | undefined;
}) {
  const { state } = props;
  const pop = useBadgePop(props.identity, state);
  if (state === "idle") return null;
  const { transform } = figureBadge(props.size);
  // Remounted per state, so its first frame is already the first frame of the pop.
  const mark = (
    <BadgeMark key={state} state={state} size={props.size} count={props.count} pop={pop} />
  );
  return transform === undefined ? mark : <G transform={transform}>{mark}</G>;
}

function BadgeMark(props: {
  state: Exclude<BouilleState, "idle">;
  size: number;
  count: number | undefined;
  pop: boolean;
}) {
  const { state } = props;
  const progress = useSharedValue(props.pop ? 0 : 1);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- starts a Reanimated animation when the badge mounts popping
  useEffect(() => {
    if (props.pop) progress.set(withTiming(1, BADGE_POP));
  }, [progress, props.pop]);
  const animatedProps = useAnimatedProps(() => {
    const p = progress.get();
    const scale = 0.4 + 0.6 * p;
    return {
      matrix: scaledAround(BADGE_CIRCLE.cx, BADGE_CIRCLE.cy, scale, scale),
      opacity: Math.min(1, p),
    };
  });
  const count = badgeCount(state, props.count);
  return (
    <AnimatedG animatedProps={animatedProps}>
      <Circle {...BADGE_CIRCLE} fill={BADGES[state]} />
      {props.size < SYMBOL_MIN_SIZE ? null : count === null ? (
        <Shapes shapes={BADGE_SYMBOLS[state]} />
      ) : (
        <Text {...BADGE_COUNT}>{count}</Text>
      )}
    </AnimatedG>
  );
}

/**
 * The face, cut around the badge so the background shows through. Kept outside the animated body
 * so the gap stays round the badge.
 */
function CutFace(props: { state: BouilleState; size: number; children: ReactNode }) {
  const id = `${useId()}-cut`;
  // The group stays across states so the face below it never remounts.
  const cut = props.state !== "idle";
  return (
    <>
      {cut ? (
        <Mask id={id} maskUnits="userSpaceOnUse" {...BADGE_CUTOUT.area}>
          <Rect {...BADGE_CUTOUT.area} fill="#fff" />
          <Circle {...figureBadge(props.size).cutout} fill="#000" />
        </Mask>
      ) : null}
      <G {...(cut ? { mask: `url(#${id})` } : {})}>{props.children}</G>
    </>
  );
}

/**
 * Room around the 100-unit box, in its units, for what moves past it: the hop and squish of the
 * face (the top of a hat, the badge's right edge) and the badge's pop. A root SVG clips what leaves
 * its view box, so the SVG reaches this far past the face's box without changing its layout.
 */
const BLEED = 14;

/**
 * The face's root SVG: `size` in layout, drawn with `BLEED` around it. The bleed takes no touches,
 * so a tap lands on the face's own box (and its `Pressable`) and never on a neighbour's margin.
 */
function FaceCanvas(props: { size: number; photo?: boolean; children: ReactNode }) {
  const pad = (props.size * BLEED) / 100;
  const edge = props.size + 2 * pad;
  return (
    <View
      style={{ width: props.size, height: props.size, overflow: "visible" }}
      // iOS Smart Invert leaves a photo as it is, as it did when expo-image drew it.
      accessibilityIgnoresInvertColors={props.photo === true}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Svg
        viewBox={`${-BLEED} ${-BLEED} ${100 + 2 * BLEED} ${100 + 2 * BLEED}`}
        width={edge}
        height={edge}
        style={{ position: "absolute", left: -pad, top: -pad }}
        pointerEvents="none"
      >
        {props.children}
      </Svg>
    </View>
  );
}

type FaceProps = {
  readonly state: BouilleState;
  readonly size: number;
  /** Decisions waiting on the user: a waiting badge shows this number instead of its "?". */
  readonly count?: number;
  /**
   * Who the face shows, such as a bot id: a recycled list row that starts showing another bot
   * draws its mood as is, without a pop of the badge or a change of pose.
   */
  readonly identity?: string;
  /** At any size, the drawing of a large face: its badge is smaller and leaves the face in view. */
  readonly smallBadge?: boolean;
};

/** The size a face is drawn for: its details and its badge depend on it, not the room it takes. */
const drawnSize = (props: FaceProps) =>
  props.smallBadge ? Math.max(props.size, LARGE_SIZE) : props.size;

/** A bot's own photo in a circle, cut around the same status badge as a bouille. */
export function BadgedPhoto(props: FaceProps & { readonly uri: string }) {
  const { state, size } = props;
  const drawn = drawnSize(props);
  const clip = `${useId()}-photo`;
  return (
    <FaceCanvas size={size} photo>
      <Defs>
        <ClipPath id={clip}>
          <Circle cx={50} cy={50} r={50} />
        </ClipPath>
      </Defs>
      <CutFace state={state} size={drawn}>
        <SvgImage
          href={{ uri: props.uri }}
          width={100}
          height={100}
          preserveAspectRatio="xMidYMid slice"
          clipPath={`url(#${clip})`}
        />
      </CutFace>
      <Badge identity={props.identity ?? ""} state={state} size={drawn} count={props.count} />
    </FaceCanvas>
  );
}

type BouilleProps = FaceProps & {
  readonly color: string;
  readonly accessory: BouilleAccessory;
  /** Round when left out. */
  readonly shape?: BouilleForm;
  /** Draws the picture without arming the engine: no breathing, blinking or change of pose. */
  readonly still?: boolean;
  /**
   * Whether the bouille is on screen; true by default. A list must pass the visibility of its
   * rows (false once scrolled out of view), or every row it keeps mounted goes on animating.
   */
  readonly visible?: boolean;
  /** A tap makes the bouille jump for joy. Meant for a large bouille, such as a bot's page. */
  readonly tappable?: boolean;
};

type FigureProps = BouilleProps & { readonly form: BouilleForm; readonly figure: Figure };

/**
 * A bot's sculpted figure, drawn from the same shapes as the desktop and animated by the same
 * engine only while it matters: a working or waiting bot breathes and blinks, a resting one is
 * still.
 */
export function Bouille(props: BouilleProps) {
  const { shape: form = "round", color, accessory, state } = props;
  const figure = drawFigure({ form, color, accessory, state, size: drawnSize(props) });
  return props.still ? (
    <StillBouille {...props} form={form} figure={figure} />
  ) : (
    <LiveBouille {...props} form={form} figure={figure} />
  );
}

const placeMatrix = (place: { x: number; y: number; scale: number; tilt: number }): Matrix => {
  const angle = (place.tilt * Math.PI) / 180;
  const cos = Math.cos(angle) * place.scale;
  const sin = Math.sin(angle) * place.scale;
  return [cos, sin, -sin, cos, place.x, place.y];
};

/** The dark line around an object: its silhouette, wider, in a shade of the bot. */
function Rim(props: { color: string; width: number; shapes: ReadonlyArray<BouilleShape> }) {
  const paint = {
    fill: props.color,
    stroke: props.color,
    strokeWidth: props.width,
    strokeLinecap: "round",
    strokeLinejoin: "round",
  } as const;
  return (
    <Shapes
      shapes={props.shapes.map((shape): BouilleShape => {
        switch (shape.tag) {
          case "path":
            return { tag: "path", props: { ...paint, ...shape.props } };
          case "circle":
            return { tag: "circle", props: { ...paint, ...shape.props } };
          case "rect":
            return { tag: "rect", props: { ...paint, ...shape.props } };
          case "ellipse":
            return { tag: "ellipse", props: { ...paint, ...shape.props } };
        }
      })}
    />
  );
}

/** The same few accessories fill every list: each drawing's elements are made once. */
const accessoryElements = new WeakMap<Figure, { behind: ReactNode; front: ReactNode }>();

const accessoryOf = (figure: Figure) => {
  const known = accessoryElements.get(figure);
  if (known) return known;
  const drawing = figure.accessory;
  const elements = {
    behind: drawing ? <Shapes shapes={drawing.behind} /> : null,
    front: drawing?.objects.map((object) => (
      <G
        key={object.transform ?? "plain"}
        {...(object.place ? { transform: placeMatrix(object.place) } : {})}
      >
        {object.rim ? <Rim color={figure.rim} {...object.rim} /> : null}
        <Shapes shapes={object.shapes} />
      </G>
    )),
  };
  accessoryElements.set(figure, elements);
  return elements;
};

const edgeOf = (figure: Figure) =>
  figure.edge === null ? {} : { stroke: figure.edge, strokeWidth: 2.6 };

function Cheeks({ figure }: { figure: Figure }) {
  return figure.cheeks.map((cheek) => <Ellipse key={cheek.cx} {...cheek} fill={figure.blush} />);
}

type FigureEye = Figure["eyes"][number];

function OpenEye({ eye }: { eye: FigureEye }) {
  const { x, y, scaleX, scaleY } = eye.place;
  const { rx, ry, glint } = FIGURE_EYE;
  // Placed without a group: a list draws two of these per bot.
  return (
    <>
      <Ellipse cx={x} cy={y} rx={rx * scaleX} ry={ry * scaleY} fill={INK} />
      <Ellipse
        cx={x + glint.cx * scaleX}
        cy={y + glint.cy * scaleY}
        rx={glint.r * scaleX}
        ry={glint.r * scaleY}
        fill="#fff"
      />
    </>
  );
}

function ShutEye({ eye }: { eye: FigureEye }) {
  return <Path d={eye.shut} fill="none" {...FIGURE_SHUT_EYE_STROKE} />;
}

function Brows({ figure }: { figure: Figure }) {
  return figure.brows === null ? null : (
    <Path d={figure.brows} fill="none" {...FIGURE_BROW_STROKE} />
  );
}

function Tear({ figure }: { figure: Figure }) {
  return figure.tear === null ? null : <Path d={figure.tear} fill="#9fd8ff" />;
}

function StillBouille(props: FigureProps) {
  const { state, size, form, figure } = props;
  const drawn = drawnSize(props);
  const body = restingBody(form, state);
  const worn = accessoryOf(figure);
  return (
    <FaceCanvas size={size}>
      <CutFace state={state} size={drawn}>
        <Path d={body.shadow} fill={figure.shade} {...edgeOf(figure)} />
        <Path d={body.light} fill={figure.color} />
        {figure.gleam ? <Path d={body.gleam} fill="none" {...FIGURE_GLEAM_STROKE} /> : null}
        {worn.behind}
        <Cheeks figure={figure} />
        {figure.eyes.map((eye) =>
          state === "done" ? (
            <ShutEye key={eye.side} eye={eye} />
          ) : (
            <OpenEye key={eye.side} eye={eye} />
          ),
        )}
        <Brows figure={figure} />
        {worn.front}
        <Tear figure={figure} />
      </CutFace>
      <Badge identity={props.identity ?? ""} state={state} size={drawn} count={props.count} />
    </FaceCanvas>
  );
}

/** A scale around (cx, cy). */
function scaledAround(cx: number, cy: number, sx: number, sy: number): Matrix {
  "worklet";
  return [sx, 0, 0, sy, cx - sx * cx, cy - sy * cy];
}

const STILL: Matrix = [1, 0, 0, 1, 0, 0];
/** Where the body stands: it turns, squashes and stretches from there. */
const FEET = { x: 50, y: 91 } as const;

function LiveEye(props: {
  pose: SharedValue<BouillePose>;
  eye: FigureEye;
  closed: boolean;
  tappable: boolean;
}) {
  const { pose, eye, closed, tappable } = props;
  const { side } = eye;
  const { x, y } = eye.place;
  // Blinks and winks squash the eye around its own centre, like the web's fill box.
  const blink = useAnimatedProps(() => {
    const p = pose.get();
    return { matrix: scaledAround(x, y, p.eyeScaleX, side === "l" ? p.eyeLScaleY : p.eyeRScaleY) };
  });
  return (
    <AnimatedG animatedProps={blink}>
      {closed ? (
        <ShutEye eye={eye} />
      ) : tappable ? (
        <JoyfulEye pose={pose} eye={eye} />
      ) : (
        <OpenEye eye={eye} />
      )}
    </AnimatedG>
  );
}

/** An open eye that a tap turns into a happy arc. */
function JoyfulEye({ pose, eye }: { pose: SharedValue<BouillePose>; eye: FigureEye }) {
  const open = useAnimatedProps(() => ({ opacity: pose.get().joy ? 0 : 1 }));
  const joy = useAnimatedProps(() => ({ opacity: pose.get().joy ? 1 : 0 }));
  return (
    <>
      <AnimatedG animatedProps={open}>
        <OpenEye eye={eye} />
      </AnimatedG>
      <AnimatedG animatedProps={joy}>
        <ShutEye eye={eye} />
      </AnimatedG>
    </>
  );
}

function LiveGleam({ bend, rest }: { bend: SharedValue<BouilleBend | null>; rest: string }) {
  const gleam = useAnimatedProps(() => ({ d: bend.get()?.gleam ?? rest }));
  return <AnimatedPath animatedProps={gleam} fill="none" {...FIGURE_GLEAM_STROKE} />;
}

function LiveBouille(props: FigureProps) {
  const { state, size, visible = true, tappable = false, identity = "", form, figure } = props;
  const drawn = drawnSize(props);
  const pose = useSharedValue<BouillePose>(REST_POSE);
  const bend = useSharedValue<BouilleBend | null>(null);
  const accessoryAnchor = figure.accessory?.anchor ?? "eyes";
  const accessoryTurn = figure.accessory?.turn ?? 0;
  const [native] = useState(() => createNativeBouille(pose, bend, visible));

  // Before the paint: a new mood would otherwise show its final pose for one frame.
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- pushes the props to the engine, whose loop and system settings are external systems
  useLayoutEffect(
    () => native.show({ identity, form, accessoryAnchor, accessoryTurn }, { size: drawn, state }),
    [native, identity, form, accessoryAnchor, accessoryTurn, drawn, state],
  );
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- leaves the engine, an external system, with the drawing
  useLayoutEffect(() => native.stop, [native]);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the list's viewability is an external input of the engine
  useEffect(() => native.setVisible(visible), [native, visible]);

  const root = useAnimatedProps(() => {
    const p = pose.get();
    const angle = (p.tilt * Math.PI) / 180;
    const a = Math.cos(angle) * p.scaleX;
    const b = Math.sin(angle) * p.scaleX;
    const c = -Math.sin(angle) * p.scaleY;
    const d = Math.cos(angle) * p.scaleY;
    const { x, y } = FEET;
    return { matrix: [a, b, c, d, x - a * x - c * y, y - b * x - d * y + p.lift] as Matrix };
  });
  const body = useAnimatedProps(() => {
    const p = pose.get();
    return { matrix: [1, 0, 0, 1, p.bodyX, p.bodyY] as Matrix };
  });
  const eyes = useAnimatedProps(() => {
    const p = pose.get();
    return { matrix: [1, 0, 0, 1, p.eyesX, p.eyesY] as Matrix };
  });
  // At rest the drawing holds the pose of its mood, as the still one does.
  const rest = restingBody(form, state);
  const { shadow: restShadow, light: restLight } = rest;
  const shadow = useAnimatedProps(() => ({ d: bend.get()?.shadow ?? restShadow }));
  const light = useAnimatedProps(() => ({ d: bend.get()?.light ?? restLight }));
  const face = useAnimatedProps(() => ({ matrix: bend.get()?.face ?? STILL }));
  const accessory = useAnimatedProps(() => ({ matrix: bend.get()?.accessory ?? STILL }));

  const worn = accessoryOf(figure);
  const drawing = (
    <FaceCanvas size={size}>
      <AnimatedG animatedProps={root}>
        <CutFace state={state} size={drawn}>
          <AnimatedG animatedProps={body}>
            <AnimatedPath animatedProps={shadow} fill={figure.shade} {...edgeOf(figure)} />
            <AnimatedPath animatedProps={light} fill={figure.color} />
            {figure.gleam ? <LiveGleam bend={bend} rest={rest.gleam} /> : null}
            <AnimatedG animatedProps={face}>
              {worn.behind}
              <Cheeks figure={figure} />
              <AnimatedG animatedProps={eyes}>
                {figure.eyes.map((eye) => (
                  <LiveEye
                    key={eye.side}
                    pose={pose}
                    eye={eye}
                    closed={state === "done"}
                    tappable={tappable}
                  />
                ))}
                <Brows figure={figure} />
              </AnimatedG>
            </AnimatedG>
            <AnimatedG animatedProps={accessory}>{worn.front}</AnimatedG>
            <Tear figure={figure} />
          </AnimatedG>
        </CutFace>
        <Badge identity={identity} state={state} size={drawn} count={props.count} />
      </AnimatedG>
    </FaceCanvas>
  );
  return tappable ? (
    <Pressable accessible={false} onPress={native.press}>
      {drawing}
    </Pressable>
  ) : (
    drawing
  );
}
