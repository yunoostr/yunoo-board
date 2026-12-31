import * as NodeModule from "node:module";

import type { IconDrawing } from "@yunoo/client-runtime/icon-drawing";

// Plain Node runs the icon modules of the web and mobile apps once it finds their extensionless
// imports, and does without the native views their components draw with.
const NATIVE_VIEWS = `export default null;
export const Circle = null, Ellipse = null, Path = null;`;

NodeModule.registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "react-native-svg") {
      return {
        url: `data:text/javascript,${encodeURIComponent(NATIVE_VIEWS)}`,
        shortCircuit: true,
      };
    }
    try {
      return nextResolve(specifier, context);
    } catch (error) {
      if (!specifier.startsWith(".")) throw error;
      try {
        return nextResolve(`${specifier}.ts`, context);
      } catch {
        return nextResolve(`${specifier}/index.ts`, context);
      }
    }
  },
});

export const webIcons = await import("../../web/src/icons/index.ts");
export const { ICON_BY_SYMBOL } = await import("../src/components/ui/symbolIcons.ts");

const attributeName = (name: string) =>
  name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

/** An icon as a file, in one color. */
export function iconSvg(
  drawing: IconDrawing,
  options: { readonly color: string; readonly strokeWidth: number; readonly filled?: boolean },
): string {
  const shapes = drawing
    .map(([tag, attributes]) => {
      const text = Object.entries(attributes)
        .filter(([name]) => name !== "key")
        .map(([name, value]) => `${attributeName(name)}="${value}"`)
        .join(" ");
      return `<${tag} ${text}/>`;
    })
    .join("")
    .replaceAll("currentColor", options.color);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" fill="${
    options.filled ? options.color : "none"
  }" stroke="${options.color}" stroke-width="${options.strokeWidth}" stroke-linecap="round" stroke-linejoin="round">${shapes}</svg>\n`;
}
