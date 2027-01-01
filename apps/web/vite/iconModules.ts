// @effect-diagnostics nodeBuiltinImport:off -- build tooling, outside the Effect runtime.
import * as NodePath from "node:path";
import type { Plugin } from "vite-plus";

const ICONS_FILE = NodePath.join(import.meta.dirname, "../src/icons/index.ts");
const ICON_QUERY = "?icon=";
const DRAWING_FILE = /[/\\]@hugeicons[/\\]core-free-icons[/\\]dist[/\\]esm[/\\]\w+Icon\.js$/;

const DRAWING_IMPORT = /^import (\w+) from ("@hugeicons\/core-free-icons\/\w+");$/gm;
const ICON = /^export const (\w+) = createIcon\(\s*("[\w-]+"),\s*(\w+),?\s*\);$/gm;

/** Each icon of `src/icons/index.ts` as a module of its own, and the file as their plain list. */
export function splitIcons(code: string) {
  const sources = new Map<string, string>();
  for (const [, drawing, source] of code.matchAll(DRAWING_IMPORT)) sources.set(drawing!, source!);
  const icons = new Map<string, string>();
  const list = code
    .replace(ICON, (_icon, name: string, className: string, drawing: string) => {
      const source = sources.get(drawing);
      icons.set(
        name,
        [
          source
            ? `import ${drawing} from ${source};`
            : `import { ${drawing} } from "@yunoo/client-runtime/icon-drawing";`,
          `import { createIcon } from "./createIcon";`,
          `export const ${name} = /* @__PURE__ */ createIcon(${className}, ${drawing});`,
        ].join("\n"),
      );
      return `import { ${name} } from "./index.ts${ICON_QUERY}${name}";\nexport { ${name} };`;
    })
    .replace(DRAWING_IMPORT, "");
  return { list, icons };
}

/** At 48 px, the largest size the app draws an icon at, this moves a line by 0.01 px at most. */
const rounded = (coordinate: string) => String(Number(Number(coordinate).toFixed(2)));

/**
 * A drawing without what the icon around it already says (see `followIconStroke`) and without the
 * decimals no screen can show. Its module stays the package's own, so its license notice does too.
 */
export function compactDrawing(code: string): string {
  return code.replace(/\{([^{}]*)\}/g, (whole, shape: string) => {
    if (!/\w+: /.test(shape)) return whole;
    const own = shape
      .replace(/stroke(?:Linecap|Linejoin): "round"(?:, )?/g, "")
      .replace(/strokeWidth: "1\.5"(?:, )?/g, "")
      .replace(/(?:, )?key: "\w+"/g, "")
      .replace(
        / d: "([^"]*)"/,
        (_path, d: string) => ` d: "${d.replace(/\d+\.\d{3,}/g, rounded)}"`,
      );
    return `{${own.includes("fill: ") ? own : own.replace(/stroke: "currentColor"(?:, )?/, "")}}`;
  });
}

/**
 * Gives each icon its own module, so a screen loads the icons it draws and not the whole family.
 * Only builds do: dev and tests read the one file, where 300 modules would each cost a request.
 */
export function iconModulesPlugin(): Plugin {
  let icons = new Map<string, string>();
  return {
    name: "yunoo:icon-modules",
    apply: "build",
    enforce: "pre",
    resolveId(source) {
      if (source.startsWith(`./index.ts${ICON_QUERY}`)) {
        return `${ICONS_FILE}${source.slice("./index.ts".length)}`;
      }
    },
    load(id) {
      if (!id.startsWith(`${ICONS_FILE}${ICON_QUERY}`)) return;
      const code = icons.get(id.slice(ICONS_FILE.length + ICON_QUERY.length));
      if (code === undefined) this.error(`No icon for ${id}`);
      return { code, moduleSideEffects: false };
    },
    transform(code, id) {
      if (DRAWING_FILE.test(id)) return { code: compactDrawing(code), map: null };
      if (NodePath.normalize(id) !== ICONS_FILE) return;
      const split = splitIcons(code);
      if (split.list.includes("createIcon(")) {
        this.error("src/icons/index.ts has an icon this build cannot put in its own module");
      }
      icons = split.icons;
      return { code: split.list, map: null, moduleSideEffects: false };
    },
  };
}
