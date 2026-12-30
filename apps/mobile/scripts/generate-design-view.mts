import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { build } from "vite-plus";

const mobileRoot = NodePath.resolve(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)), "..");
const webSource = NodePath.resolve(mobileRoot, "../web/src");

/**
 * Builds the web editor's own drawing for the WebView: a script that defines `YunooDesign`, and the
 * styles that declare its fonts, each font in them.
 */
export async function buildDesignView() {
  const result = await build({
    configFile: false,
    logLevel: "silent",
    define: { "process.env.NODE_ENV": '"production"' },
    // Metro runs this in development too, where the default is a call that React's own build lacks.
    oxc: { jsx: { runtime: "automatic", development: false } },
    resolve: { alias: { "~": webSource } },
    build: {
      write: false,
      target: "es2022",
      minify: true,
      cssCodeSplit: false,
      rolldownOptions: {
        // Whole schemas would come along with the one that is used.
        treeshake: { moduleSideEffects: (id) => !/[/]packages[/](contracts|shared)[/]/.test(id) },
      },
      lib: {
        entry: NodePath.join(webSource, "components/design/phone/phoneMain.tsx"),
        name: "YunooDesign",
        formats: ["iife"],
      },
    },
  });
  const outputs = (Array.isArray(result) ? result : [result]).flatMap((bundle) =>
    "output" in bundle ? bundle.output : [],
  );
  const script = outputs.find((output) => output.type === "chunk")?.code;
  const fonts = outputs.find(
    (output) => output.type === "asset" && output.fileName.endsWith(".css"),
  );
  if (script === undefined || fonts?.type !== "asset") {
    throw new Error("The design view did not emit its script and its fonts.");
  }
  return { script, fonts: String(fonts.source) };
}

/** Writes them where Metro reads them. */
export async function generateDesignView() {
  const root = NodePath.join(mobileRoot, ".generated", "design-view");
  await NodeFSP.mkdir(root, { recursive: true });
  for (const [file, contents] of [
    ["index.js", `module.exports = ${JSON.stringify(await buildDesignView())};\n`],
    ["package.json", '{"main":"index.js"}\n'],
  ] as const) {
    const destination = NodePath.join(root, file);
    const previous = await NodeFSP.readFile(destination, "utf8").catch(() => null);
    if (previous !== contents) await NodeFSP.writeFile(destination, contents);
  }
}
