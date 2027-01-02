// The colors and sizes of the docs are the app's: they are read from its stylesheet at build time,
// under the same names, so a color changed in the app changes here too.

const block = (css: string, start: string, end: string) => {
  const from = css.indexOf(start);
  const to = from === -1 ? -1 : css.indexOf(end, from + start.length);
  const values = css.slice(from + start.length, to).match(/--nd-[\w-]+: *[^;]+;/g);
  if (to === -1 || !values) {
    throw new Error(`apps/docs/design.ts: no "${start}" in apps/web/src/new-design.css.`);
  }
  return values;
};

const LIGHT = "html:root:not([data-theme-id]) {";
const DARK = "@variant dark {";

/** The `--nd-*` values of apps/web/src/new-design.css, for a page that has its theme on `<html>`. */
export function readDesign(css: string) {
  const sizes = block(css, "html:root {", "}");
  const light = block(css, LIGHT, DARK);
  const dark = block(css.slice(css.indexOf(LIGHT)), DARK, "}");
  const color = (values: readonly string[], name: string) => {
    const value = values.find((entry) => entry.startsWith(`--nd-${name}:`));
    const hex = value && /#[\da-f]{6}/i.exec(value)?.[0];
    if (!hex) throw new Error(`apps/docs/design.ts: no --nd-${name} in new-design.css.`);
    return hex;
  };
  return {
    css: `:root{${[...sizes, ...light].join("")}}\n:root[data-theme="dark"]{${dark.join("")}}`,
    text: { light: color(light, "text"), dark: color(dark, "text") },
    panel: { light: color(light, "panel"), dark: color(dark, "panel") },
  };
}
