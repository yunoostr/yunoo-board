import {
  followIconStroke,
  ICON_STROKE_WIDTH,
  type IconDrawing,
} from "@yunoo/client-runtime/icon-drawing";
import { createElement, type FunctionComponent, type SVGProps } from "react";

export interface IconProps extends SVGProps<SVGSVGElement> {
  readonly size?: string | number;
}

export type IconComponent = FunctionComponent<IconProps>;

/** An icon that also gives its shapes, for the places that draw without React. */
export type DrawnIcon = IconComponent & { readonly drawing: IconDrawing };

function isNamed(props: object): boolean {
  return Object.keys(props).some(
    (prop) => prop.startsWith("aria-") || prop === "role" || prop === "title",
  );
}

/**
 * `name` ends up in the class, as `lucide lucide-<name>`. Themes that people saved restyle
 * `svg.lucide`, so the class outlives the icon family it is named after.
 */
export function createIcon(name: string, familyDrawing: IconDrawing): DrawnIcon {
  const drawing = followIconStroke(familyDrawing);
  const shapes = drawing.map(([tag, attributes], index) =>
    createElement(tag, { ...attributes, key: index }),
  );
  function IconSvg({
    size = 24,
    color = "currentColor",
    strokeWidth = ICON_STROKE_WIDTH,
    className,
    children,
    ...props
  }: IconProps) {
    return createElement(
      "svg",
      {
        xmlns: "http://www.w3.org/2000/svg",
        width: size,
        height: size,
        viewBox: "0 0 24 24",
        fill: "none",
        stroke: color,
        strokeWidth,
        strokeLinecap: "round",
        strokeLinejoin: "round",
        className: `lucide lucide-${name}${className ? ` ${className}` : ""}`,
        ...(!children && !isNamed(props) ? { "aria-hidden": true } : {}),
        ...props,
      },
      shapes,
      children,
    );
  }
  return Object.assign(IconSvg, { drawing });
}
