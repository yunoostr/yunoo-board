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
import { Image } from "expo-image";
import { View } from "react-native";
import Svg, { Circle, Ellipse, G, Path, Rect } from "react-native-svg";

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

/**
 * A bot's face, drawn from the same shapes as the desktop. A bot with a photo (`imageUri`) shows
 * it in a circle with the same status badge.
 */
export function Bouille(props: {
  readonly color: string;
  readonly accessory: BouilleAccessory;
  readonly state: BouilleState;
  readonly size: number;
  /** Reserved for the animations: the picture is still for now. */
  readonly still?: boolean;
  readonly imageUri?: string;
}) {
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
