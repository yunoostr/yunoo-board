import {
  ACCESSORY_SHAPES,
  BADGE_CIRCLE,
  BADGE_RING,
  BADGE_SYMBOLS,
  BADGES,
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
import { Image } from "expo-image";
import { type ComponentType, useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import Animated, {
  type SharedValue,
  useAnimatedProps,
  useSharedValue,
} from "react-native-reanimated";
import Svg, { Circle, Ellipse, G, type GProps, Path, Rect } from "react-native-svg";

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

function Badge(props: { state: Exclude<BouilleState, "idle">; size: number }) {
  return (
    <G>
      <Circle {...BADGE_CIRCLE} fill={BADGES[props.state]} {...BADGE_RING} />
      {props.size >= SYMBOL_MIN_SIZE ? <Shapes shapes={BADGE_SYMBOLS[props.state]} /> : null}
    </G>
  );
}

const OVERFLOW_VISIBLE = { overflow: "visible" } as const;

type BouilleProps = {
  readonly color: string;
  readonly accessory: BouilleAccessory;
  readonly state: BouilleState;
  readonly size: number;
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
  const badge = state === "idle" ? null : <Badge state={state} size={size} />;

  if (props.imageUri !== undefined) {
    return (
      <View
        style={{ width: size, height: size }}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <Image
          source={{ uri: props.imageUri }}
          accessibilityIgnoresInvertColors
          style={{ width: size, height: size, borderRadius: size / 2 }}
        />
        {badge ? (
          <Svg
            viewBox="0 0 100 100"
            width={size}
            height={size}
            style={{ position: "absolute", ...OVERFLOW_VISIBLE }}
          >
            {badge}
          </Svg>
        ) : null}
      </View>
    );
  }

  return (
    <Svg
      viewBox="0 0 100 100"
      width={size}
      height={size}
      style={OVERFLOW_VISIBLE}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <G>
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
      </G>
      {badge}
    </Svg>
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
    <Svg
      viewBox="0 0 100 100"
      width={size}
      height={size}
      style={OVERFLOW_VISIBLE}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <AnimatedG animatedProps={root}>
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
        {state === "idle" ? null : <Badge state={state} size={size} />}
      </AnimatedG>
    </Svg>
  );
  return props.tappable ? (
    <Pressable accessible={false} onPress={native.press}>
      {face}
    </Pressable>
  ) : (
    face
  );
}
