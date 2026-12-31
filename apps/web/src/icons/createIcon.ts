import { createElement, type FunctionComponent, type SVGProps } from "react";

/** The shapes of an icon, on a 24 by 24 grid. */
export type IconDrawing = ReadonlyArray<
  readonly [tag: string, attributes: Readonly<Record<string, string | number>>]
>;

export interface IconProps extends SVGProps<SVGSVGElement> {
  readonly size?: string | number;
}

export type IconComponent = FunctionComponent<IconProps>;

/** An icon that also gives its shapes, for the places that draw without React. */
export type DrawnIcon = IconComponent & { readonly drawing: IconDrawing };

const FAMILY_STROKE_WIDTH = "1.5";

/** Heavier than the family's own: at 12 and 14 px, 1.5 fades on a standard-density screen. */
export const ICON_STROKE_WIDTH = 1.75;

// The family repeats its stroke on every shape, where neither a prop nor a class on the <svg> could
// change it. Leave the shapes only what differs, such as a heavier dot, so they follow the <svg>.
function followSvgStroke(drawing: IconDrawing): IconDrawing {
  return drawing.map(([tag, { stroke, strokeWidth, strokeLinecap, strokeLinejoin, ...shape }]) => [
    tag,
    {
      ...shape,
      ...(shape.fill !== undefined && stroke === undefined ? { stroke: "none" } : {}),
      ...(strokeWidth !== undefined && strokeWidth !== FAMILY_STROKE_WIDTH ? { strokeWidth } : {}),
      ...(strokeLinecap !== undefined && strokeLinecap !== "round" ? { strokeLinecap } : {}),
      ...(strokeLinejoin !== undefined && strokeLinejoin !== "round" ? { strokeLinejoin } : {}),
    },
  ]);
}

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
  const drawing = followSvgStroke(familyDrawing);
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
