import {
  ACCESSORY_SHAPES,
  BADGE_CIRCLE,
  BADGE_COUNT,
  BADGE_CUTOUT,
  BADGE_SYMBOLS,
  BADGES,
  badgeCount,
  BODY,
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
import { type BouillePose, REST_POSE } from "@yunoo/client-runtime/bouille/engine";
import { type ComponentType, type ReactNode, useEffect, useId, useState } from "react";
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
import { bouilleEngine, createNativeBouille } from "./bouilleEngine";

type Matrix = [number, number, number, number, number, number];

// `matrix` is the native prop that every transform prop of a group ends up in; the typings omit it,
// and a worklet cannot go through the JS side that derives it.
const AnimatedG = Animated.createAnimatedComponent(
  G as ComponentType<GProps & { matrix?: Matrix }>,
);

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
  // Remounted per state, so its first frame is already the first frame of the pop.
  return <BadgeMark key={state} state={state} size={props.size} count={props.count} pop={pop} />;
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
      matrix: around(BADGE_CIRCLE.cx, BADGE_CIRCLE.cy, scale, scale),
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
function CutFace(props: { state: BouilleState; children: ReactNode }) {
  const id = `${useId()}-cut`;
  // The group stays across states so the face below it never remounts.
  const cut = props.state !== "idle";
  return (
    <>
      {cut ? (
        <Mask id={id} maskUnits="userSpaceOnUse" {...BADGE_CUTOUT.area}>
          <Rect {...BADGE_CUTOUT.area} fill="#fff" />
          <Circle {...BADGE_CUTOUT.circle} fill="#000" />
        </Mask>
      ) : null}
      <G {...(cut ? { mask: `url(#${id})` } : {})}>{props.children}</G>
    </>
  );
}

/**
 * Room around the 100-unit box, in its units, for what moves past it: the hop and squish of the
 * face (the top of a hard hat, the badge's right edge) and the badge's pop. A root SVG clips what
 * leaves its view box, so the SVG reaches this far past the face's box without changing its layout.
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

/** A bot's photo in a circle, cut around its status badge (`children`). */
function PhotoFace(props: { uri: string; state: BouilleState; size: number; children: ReactNode }) {
  const clip = `${useId()}-photo`;
  return (
    <FaceCanvas size={props.size} photo>
      <Defs>
        <ClipPath id={clip}>
          <Circle cx={50} cy={50} r={50} />
        </ClipPath>
      </Defs>
      <CutFace state={props.state}>
        <SvgImage
          href={{ uri: props.uri }}
          width={100}
          height={100}
          preserveAspectRatio="xMidYMid slice"
          clipPath={`url(#${clip})`}
        />
      </CutFace>
      {props.children}
    </FaceCanvas>
  );
}

type BouilleProps = {
  readonly color: string;
  readonly accessory: BouilleAccessory;
  readonly state: BouilleState;
  readonly size: number;
  /** Decisions waiting on the user: a waiting badge shows this number instead of its "?". */
  readonly count?: number;
  /**
   * Who the face shows, such as a bot id: a recycled list row that starts showing another bot
   * draws its badge as is instead of popping it.
   */
  readonly identity?: string;
  /** Draws the picture without arming the engine: no breathing, blinking or hopping. */
  readonly still?: boolean;
  readonly imageUri?: string;
  /**
   * Whether the bouille is on screen; true by default. A list must pass the visibility of its
   * rows (false once scrolled out of view), or every row it keeps mounted goes on animating.
   */
  readonly visible?: boolean;
  /** A tap makes the bouille jump for joy. Meant for a large bouille, such as a bot's page. */
  readonly tappable?: boolean;
};

/**
 * A bot's face, drawn from the same shapes as the desktop, and animated by the same engine only
 * while it matters: a working or waiting bot breathes and blinks, a resting one is still. A bot
 * with a photo (`imageUri`) shows it in a circle with the same status badge.
 */
export function Bouille(props: BouilleProps) {
  return props.still || props.imageUri !== undefined ? (
    <StillBouille {...props} />
  ) : (
    <LiveBouille {...props} />
  );
}

function StillBouille(props: BouilleProps) {
  const { state, size } = props;
  const shape = EYE_SHAPES[state];
  const color = state === "error" ? desaturate(props.color, 0.45) : props.color;
  const closed = state === "done";
  const badge = (
    <Badge identity={props.identity ?? ""} state={state} size={size} count={props.count} />
  );

  if (props.imageUri !== undefined) {
    // Drawn in the SVG, so the photo is cut around the badge like a bouille.
    return (
      <PhotoFace uri={props.imageUri} state={state} size={size}>
        {badge}
      </PhotoFace>
    );
  }

  return (
    <FaceCanvas size={size}>
      <CutFace state={state}>
        <Path d={BODY} fill={color} />
        {EYES.map(({ side, x }) =>
          closed ? (
            <Path key={side} d={closedEyePath(x)} fill="none" {...CLOSED_EYE_STROKE} />
          ) : (
            <G key={side} transform={`translate(${x} ${55 + shape.lift}) scale(1 ${shape.scaleY})`}>
              <Ellipse rx={EYE_OPEN.rx} ry={EYE_OPEN.ry} fill={INK} />
              <Circle {...EYE_OPEN.glint} fill="#fff" />
            </G>
          ),
        )}
        {CHEEKS.map((cheek) => (
          <Ellipse key={cheek.cx} {...cheek} fill={CHEEK} opacity={CHEEK_OPACITY} />
        ))}
        <Shapes shapes={ACCESSORY_SHAPES[props.accessory]} />
        {state === "error" ? <Shapes shapes={[TEAR]} /> : null}
      </CutFace>
      {badge}
    </FaceCanvas>
  );
}

type EyeShape = { scaleY: number; lift: number };

/** A scale around (cx, cy), then a shift. */
function around(cx: number, cy: number, sx: number, sy: number, dx = 0, dy = 0): Matrix {
  "worklet";
  return [sx, 0, 0, sy, cx - sx * cx + dx, cy - sy * cy + dy];
}

type Drawing = {
  readonly pose: SharedValue<BouillePose>;
  /** The state's own eye shape; the pose adds the transition to it. */
  readonly shape: SharedValue<EyeShape>;
};

function LiveEye(props: Drawing & { side: "l" | "r"; x: number; closed: boolean }) {
  const { pose, shape, side, x, closed } = props;
  // Blinks and winks squash the eye around its own centre, like the web's fill box.
  const eye = useAnimatedProps(() => {
    const p = pose.get();
    const lift = closed ? 0 : shape.get().lift + p.shapeLift;
    return {
      matrix: around(x, 55 + lift, p.eyeScaleX, side === "l" ? p.eyeLScaleY : p.eyeRScaleY),
    };
  });
  const open = useAnimatedProps(() => {
    const p = pose.get();
    const s = shape.get();
    return {
      matrix: [1, 0, 0, s.scaleY + p.shapeScaleY, x, 55 + s.lift + p.shapeLift] as Matrix,
      opacity: p.joy ? 0 : 1,
    };
  });
  const joy = useAnimatedProps(() => ({ opacity: pose.get().joy ? 1 : 0 }));
  return (
    <AnimatedG animatedProps={eye}>
      {closed ? (
        <Path d={closedEyePath(x)} fill="none" {...CLOSED_EYE_STROKE} />
      ) : (
        <>
          <AnimatedG animatedProps={open}>
            <Ellipse rx={EYE_OPEN.rx} ry={EYE_OPEN.ry} fill={INK} />
            <Circle {...EYE_OPEN.glint} fill="#fff" />
          </AnimatedG>
          <AnimatedG animatedProps={joy}>
            <Path d={closedEyePath(x)} fill="none" {...CLOSED_EYE_STROKE} />
          </AnimatedG>
        </>
      )}
    </AnimatedG>
  );
}

function LiveCheek(props: { pose: SharedValue<BouillePose>; cheek: (typeof CHEEKS)[number] }) {
  const { pose, cheek } = props;
  const animatedProps = useAnimatedProps(() => {
    const scale = pose.get().cheeksScale;
    return { matrix: around(cheek.cx, cheek.cy, scale, scale) };
  });
  return (
    <AnimatedG animatedProps={animatedProps}>
      <Ellipse {...cheek} fill={CHEEK} opacity={CHEEK_OPACITY} />
    </AnimatedG>
  );
}

function LiveBouille(props: BouilleProps) {
  const { state, size, visible = true } = props;
  const pose = useSharedValue<BouillePose>(REST_POSE);
  const shape = useSharedValue<EyeShape>(EYE_SHAPES[state]);
  const [native] = useState(() => createNativeBouille(pose, visible));

  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the engine's loop and system settings are external systems
  useEffect(() => bouilleEngine.track(native.node), [native]);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- pushes the props to the engine, after the effect above
  useEffect(() => {
    shape.set(EYE_SHAPES[state]);
    bouilleEngine.update(native.node, { size, state });
  }, [native, shape, size, state]);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the list's viewability is an external input of the engine
  useEffect(() => native.setVisible(visible), [native, visible]);

  const root = useAnimatedProps(() => {
    const p = pose.get();
    return { matrix: around(50, 85, p.scaleX, p.scaleY, 0, p.lift) };
  });
  const body = useAnimatedProps(() => {
    const p = pose.get();
    return { matrix: [1, 0, 0, 1, p.bodyX, p.bodyY] as Matrix };
  });
  const eyes = useAnimatedProps(() => {
    const p = pose.get();
    return { matrix: [1, 0, 0, 1, p.eyesX, p.eyesY] as Matrix };
  });

  const color = state === "error" ? desaturate(props.color, 0.45) : props.color;
  const face = (
    <FaceCanvas size={size}>
      <AnimatedG animatedProps={root}>
        <CutFace state={state}>
          <AnimatedG animatedProps={body}>
            <Path d={BODY} fill={color} />
            <AnimatedG animatedProps={eyes}>
              {EYES.map(({ side, x }) => (
                <LiveEye
                  key={side}
                  pose={pose}
                  shape={shape}
                  side={side}
                  x={x}
                  closed={state === "done"}
                />
              ))}
            </AnimatedG>
            {CHEEKS.map((cheek) => (
              <LiveCheek key={cheek.cx} pose={pose} cheek={cheek} />
            ))}
            <Shapes shapes={ACCESSORY_SHAPES[props.accessory]} />
            {state === "error" ? <Shapes shapes={[TEAR]} /> : null}
          </AnimatedG>
        </CutFace>
        <Badge identity={props.identity ?? ""} state={state} size={size} count={props.count} />
      </AnimatedG>
    </FaceCanvas>
  );
  return props.tappable ? (
    <Pressable accessible={false} onPress={native.press}>
      {face}
    </Pressable>
  ) : (
    face
  );
}
