// @effect-diagnostics nodeBuiltinImport:off - a one-off generator script, not app code.
// Writes the custom glyphs src/ui/Icon.tsx draws in place of SF Symbols as bundled SVGs (React
// Nitro has no runtime SVG), from the same artwork apps/mobile uses: its symbol table, its
// BrowserAppIcon, and the Pierre file icons of its file tree and file links (apps/mobile/scripts/sync-pierre-file-icons.mjs, here as vectors). Run after one changes:
//   vp run app-icons
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { ICON_STROKE_WIDTH, type IconDrawing } from "@yunoo/client-runtime/icon-drawing";

import { ICON_BY_SYMBOL, iconSvg, webIcons } from "../../mobile/scripts/icon-drawings.ts";

const mobile = NodePath.join(import.meta.dirname, "../../mobile");

// The names apps/mobile's table has no SF Symbol for, or draws its own way on iOS too.
const GLYPHS = [
  "file.diff",
  "arrow.triangle.pull",
  "arrow.triangle.merge",
  "arrow.triangle.branch",
  "arrow.branch",
  "git.pull-request.closed",
  "git.pull-request.draft",
  "git.issue",
  "robot",
] as const;

interface Glyph {
  readonly drawing: IconDrawing;
  readonly filled: boolean;
}

// Drawn as a tinted mask, so black stands for the tint.
const glyphSvg = ({ drawing, filled }: Glyph, strokeWidth = ICON_STROKE_WIDTH) =>
  iconSvg(drawing, { color: "#000000", strokeWidth, filled });

const symbolGlyph = (icon: (typeof ICON_BY_SYMBOL)[keyof typeof ICON_BY_SYMBOL]): Glyph =>
  "filled" in icon
    ? { drawing: icon.filled.drawing, filled: true }
    : { drawing: icon.drawing, filled: false };

const plain = ({ drawing }: { readonly drawing: IconDrawing }): Glyph => ({
  drawing,
  filled: false,
});

// apps/mobile/src/features/threads/BrowserAppIcon.tsx.
const BROWSER_APP: IconDrawing = [
  [
    "path",
    { d: "M8.5 19H7.2C4.4 19 3 17.5 3 14.6V7.4C3 4.5 4.5 3 7.4 3h8.2C18.5 3 20 4.5 20 7.4v2.4" },
  ],
  ["circle", { cx: "7.4", cy: "7.2", r: "0.75", fill: "#000000", stroke: "none" }],
  ["path", { d: "M11.2 7.2h4.3" }],
  ["path", { d: "m12.4 11.4 7.5 2.6-3.4 1.6-1.5 3.6z", fill: "#000000", stroke: "none" }],
];

/** An object literal from apps/mobile's Pierre icon script, so its colors stay the one source. */
function scriptObject(source: string, name: string): Record<string, string> {
  const literal = source.match(new RegExp(`const ${name} = (\\{[\\s\\S]*?\\n\\});`))?.[1];
  if (literal === undefined) throw new Error(`Could not read ${name} from sync-pierre-file-icons`);
  return new Function(`return ${literal};`)();
}

function spriteSymbol(sprite: string, id: string) {
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = sprite.match(new RegExp(`<symbol id="${escaped}"([^>]*)>([\\s\\S]*?)<\\/symbol>`));
  if (match === null) throw new Error(`Missing Pierre icon symbol: ${id}`);
  return { body: match[2]!, viewBox: match[1]!.match(/viewBox="([^"]+)"/)?.[1] ?? "0 0 16 16" };
}

// The colors are fixed, as apps/mobile's rendered PNGs are, so `currentColor` takes the token's.
function fileSvg(symbol: { body: string; viewBox: string }, color: string): string {
  const [, , width, height] = symbol.viewBox.split(" ");
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${symbol.viewBox}" width="${width}" height="${height}">` +
    symbol.body
      .replace(/currentcolor/gi, color)
      .replace(/\s+/g, " ")
      .trim() +
    "</svg>\n"
  );
}

const pierreScript = NodeFS.readFileSync(
  NodePath.join(mobile, "scripts/sync-pierre-file-icons.mjs"),
  "utf8",
);
const colors = scriptObject(pierreScript, "colors");
const customIcons = scriptObject(pierreScript, "customIcons");
const pierreIcons = NodeFS.readFileSync(
  NodePath.join(mobile, "../web/src/pierre-icons.ts"),
  "utf8",
);
const customSprite = pierreIcons.match(/const YUNOO_FILE_ICON_SPRITE = `([\s\S]*?)`;/)?.[1];
if (customSprite === undefined) throw new Error("Could not read YUNOO_FILE_ICON_SPRITE");
const trees: { getBuiltInSpriteSheet: (set: string) => string } = await import(
  NodeURL.pathToFileURL(NodePath.join(mobile, "node_modules/@pierre/trees/dist/index.js")).href
);
const builtInSprite = trees.getBuiltInSpriteSheet("complete");

const directory = NodePath.join(import.meta.dirname, "../src/ui/icons");
NodeFS.rmSync(directory, { recursive: true, force: true });
NodeFS.mkdirSync(NodePath.join(directory, "files"), { recursive: true });

const glyphImports: string[] = [];
const glyphEntries: string[] = [];
const symbolFile = (name: string) => name.replaceAll(".", "-");
const writeGlyph = (name: string, file: string, svg: string) => {
  const identifier = `glyph_${file.replace(/[^A-Za-z0-9]/g, "_")}`;
  if (!glyphImports.some((line) => line.includes(` ${identifier} `))) {
    NodeFS.writeFileSync(NodePath.join(directory, `${file}.svg`), svg);
    glyphImports.push(`import ${identifier} from "./${file}.svg";`);
  }
  glyphEntries.push(`  ${JSON.stringify(name)}: ${identifier},`);
};
for (const name of GLYPHS.toSorted()) {
  writeGlyph(name, symbolFile(name), glyphSvg(symbolGlyph(ICON_BY_SYMBOL[name])));
}
writeGlyph("browser.app", "browser-app", glyphSvg(plain({ drawing: BROWSER_APP }), 1.9));

// SF Symbols this app names and apps/mobile's table does not.
const ANDROID_EXTRA_SYMBOLS = {
  "arrow.right.circle": webIcons.ArrowRightIcon,
  atom: webIcons.CpuIcon,
  book: webIcons.BookOpenIcon,
  "bubble.left.and.text.bubble.right": webIcons.MessagesSquareIcon,
  "chevron.up.chevron.down": webIcons.ChevronsUpDownIcon,
  cpu: webIcons.CpuIcon,
  "doc.richtext": webIcons.FileTextIcon,
  exclamationmark: webIcons.CircleAlertIcon,
  "exclamationmark.triangle.fill": webIcons.TriangleAlertIcon,
  key: webIcons.KeyRoundIcon,
  "minus.circle": webIcons.MinusIcon,
  "person.crop.circle.fill": webIcons.UserIcon,
  "rectangle.portrait.and.arrow.right": webIcons.UnplugIcon,
  "smallcircle.filled.circle": webIcons.CircleDotIcon,
  "square.split.2x1": webIcons.Columns2Icon,
  "square.stack.3d.up": webIcons.LayersIcon,
  stethoscope: webIcons.StethoscopeIcon,
  "text.badge.plus": webIcons.MessageSquarePlusIcon,
  waveform: webIcons.AudioLinesIcon,
};

const androidGlyphs = new Map<string, Glyph>([
  ...Object.entries(ANDROID_EXTRA_SYMBOLS).map(([name, icon]) => [name, plain(icon)] as const),
  ...Object.entries(ICON_BY_SYMBOL).map(([name, icon]) => [name, symbolGlyph(icon)] as const),
]);
for (const name of GLYPHS) androidGlyphs.delete(name);
NodeFS.mkdirSync(NodePath.join(directory, "android"), { recursive: true });
const androidImports: string[] = [];
const androidEntries: string[] = [];
const identifierBySvg = new Map<string, string>();
for (const [symbol, glyph] of [...androidGlyphs].toSorted(([a], [b]) => a.localeCompare(b))) {
  const svg = glyphSvg(glyph);
  let identifier = identifierBySvg.get(svg);
  if (identifier === undefined) {
    const file = symbolFile(symbol);
    identifier = `sym_${file.replace(/[^A-Za-z0-9]/g, "_")}`;
    identifierBySvg.set(svg, identifier);
    NodeFS.writeFileSync(NodePath.join(directory, "android", `${file}.svg`), svg);
    androidImports.push(`import ${identifier} from "./android/${file}.svg";`);
  }
  androidEntries.push(`  ${JSON.stringify(symbol)}: ${identifier},`);
}
NodeFS.writeFileSync(
  NodePath.join(directory, "androidSymbols.ts"),
  "// Generated by scripts/app-icons.ts.\n" +
    'import type { ImageLoader } from "nitro-ui-renderer/hybrids";\n\n' +
    androidImports.join("\n") +
    "\n\n/** Android vector fallbacks for SF Symbol names used across mobile-nitro. */\n" +
    "export const androidSymbolIcons: Record<string, ImageLoader> = {\n" +
    androidEntries.join("\n") +
    "\n};\n",
);

const fileImports: string[] = [];
const fileEntries: string[] = [];
const builtInTokens = [...builtInSprite.matchAll(/<symbol id="file-tree-builtin-([^"]+)"/g)].map(
  (match) => match[1]!,
);
const tokens = [...new Set([...builtInTokens, ...Object.keys(customIcons)])].toSorted();
for (const token of tokens) {
  const symbol =
    customIcons[token] !== undefined
      ? spriteSymbol(customSprite, customIcons[token])
      : spriteSymbol(builtInSprite, `file-tree-builtin-${token}`);
  NodeFS.writeFileSync(
    NodePath.join(directory, "files", `${token}.svg`),
    fileSvg(symbol, colors[token] ?? colors.default!),
  );
  fileImports.push(`import file_${token} from "./files/${token}.svg";`);
  fileEntries.push(`  ${token}: file_${token},`);
}

// Nitro UI's bundler files each imported image in the asset catalog under a hash of its bytes
// (nitro-ui-bundler readImageAsset); native views that draw icons themselves load them by it.
const vectorAssetName = (svg: string) =>
  `nitro_image_${NodeCrypto.createHash("sha256").update("svg").update(svg).digest("hex")}`;
const bitmapAssetName = (path: string) => {
  const hash = NodeCrypto.createHash("sha256").update("png");
  const stem = path.replace(/\.png$/u, "");
  for (const scale of [1, 2, 3]) {
    for (const candidate of [`${stem}@${scale}x.png`, ...(scale === 1 ? [path] : [])]) {
      if (!NodeFS.existsSync(candidate)) continue;
      const data = NodeFS.readFileSync(candidate);
      hash.update(`${scale}:${data.length}:`).update(data);
    }
  }
  return `nitro_image_${hash.digest("hex")}`;
};
const fileAssetEntries = tokens.map(
  (token) =>
    `  ${token}: ${JSON.stringify(vectorAssetName(NodeFS.readFileSync(NodePath.join(directory, "files", `${token}.svg`), "utf8")))},`,
);

// apps/mobile's composer chip icons (contextChipIcons.generated.ts), imported in place.
const chipDirectory = NodePath.join(mobile, "assets/context-chip-icons");
const chipFiles = NodeFS.readdirSync(chipDirectory)
  .filter((file) => file.endsWith(".png") && !/@[23]x\.png$/u.test(file))
  .toSorted();
const chipImports = chipFiles.map(
  (file) =>
    `import chip_${file.replace(/\.png$/u, "").replace(/[^A-Za-z0-9]/g, "_")} from "../../../../mobile/assets/context-chip-icons/${file}";`,
);
const chipEntries = chipFiles.map((file) => {
  const name = file.replace(/\.png$/u, "");
  return `  ${JSON.stringify(name)}: { image: chip_${name.replace(/[^A-Za-z0-9]/g, "_")}, asset: ${JSON.stringify(bitmapAssetName(NodePath.join(chipDirectory, file)))} },`;
});
NodeFS.writeFileSync(
  NodePath.join(directory, "chipIcons.ts"),
  "// Generated by scripts/app-icons.ts.\n" +
    'import type { ImageLoader } from "nitro-ui-renderer/hybrids";\n\n' +
    chipImports.join("\n") +
    "\n\n/** apps/mobile's chip glyphs and provider logos, with the asset name native chips load. */\n" +
    "export const chipIcons: Record<string, { readonly image: ImageLoader; readonly asset: string }> = {\n" +
    chipEntries.join("\n") +
    "\n};\n\n" +
    "/** `fileIcons`' asset names, for native views that draw file icons themselves. */\n" +
    "export const fileIconAssets: Record<string, string> = {\n" +
    fileAssetEntries.join("\n") +
    "\n};\n",
);

NodeFS.writeFileSync(
  NodePath.join(directory, "index.ts"),
  "// Generated by scripts/app-icons.ts.\n" +
    'import type { ImageLoader } from "nitro-ui-renderer/hybrids";\n\n' +
    [...glyphImports, ...fileImports].join("\n") +
    "\n\n/** Monochrome glyphs by the SF Symbol-style names apps/mobile gives them; drawn as a tinted mask. */\n" +
    "export const glyphIcons: Record<string, ImageLoader> = {\n" +
    glyphEntries.join("\n") +
    "\n};\n\n" +
    "/** Pierre file icons in their own colors, by `resolveMarkdownFileIcon` token. */\n" +
    "export const fileIcons: Record<string, ImageLoader> = {\n" +
    fileEntries.join("\n") +
    "\n};\n",
);
console.log(`Wrote ${glyphImports.length} glyphs and ${tokens.length} file icons to ${directory}`);
