import {
  followIconStroke,
  ICON_STROKE_WIDTH,
  type IconDrawing,
} from "@yunoo/client-runtime/icon-drawing";
import { createElement, type FunctionComponent, type ReactElement } from "react";
import type { ColorValue, StyleProp, ViewStyle } from "react-native";
import Svg, { Circle, Ellipse, Path } from "react-native-svg";

export interface IconProps {
  readonly size?: number;
  readonly color?: ColorValue;
  /** On the 24 by 24 grid of the drawing: it scales with the icon. */
  readonly strokeWidth?: number;
  /** Fills the shapes too, for a state that is on. Meant for drawings with a closed outline. */
  readonly filled?: boolean;
  readonly style?: StyleProp<ViewStyle>;
  readonly testID?: string;
  readonly accessibilityLabel?: string;
}

/** An icon that also gives its shapes, for the scripts that draw it without React. */
export type DrawnIcon = FunctionComponent<IconProps> & { readonly drawing: IconDrawing };

type Draw = (attributes: IconDrawing[number][1], key: number) => ReactElement;

const SHAPES: Readonly<Record<string, Draw>> = {
  circle: (attributes, key) => createElement(Circle, { ...attributes, key }),
  ellipse: (attributes, key) => createElement(Ellipse, { ...attributes, key }),
  path: (attributes, key) => createElement(Path, { ...attributes, key }),
};

export function createIcon(familyDrawing: IconDrawing): DrawnIcon {
  const drawing = followIconStroke(familyDrawing);
  const shapes = drawing.map(([tag, attributes], index) => {
    const draw = SHAPES[tag];
    if (!draw) throw new Error(`Icons cannot draw a <${tag}> yet.`);
    return draw(attributes, index);
  });
  function IconSvg({
    size = 24,
    color = "currentColor",
    strokeWidth = ICON_STROKE_WIDTH,
    filled = false,
    ...props
  }: IconProps) {
    return createElement(
      Svg,
      {
        width: size,
        height: size,
        viewBox: "0 0 24 24",
        color,
        fill: filled ? color : "none",
        stroke: color,
        strokeWidth,
        strokeLinecap: "round",
        strokeLinejoin: "round",
        ...props,
      },
      shapes,
    );
  }
  return Object.assign(IconSvg, { drawing });
}
