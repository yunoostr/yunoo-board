// @effect-diagnostics nodeBuiltinImport:off -- build tooling, outside the Effect runtime.
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { build } from "vite-plus";

const webSource = NodePath.resolve(
  NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)),
  "../src",
);

/**
 * Builds the web editor's own drawing for a page that is not the web app: a script that defines
 * `name`, and the styles that declare its fonts, each font in them. `entry` is in the editor's
 * folder.
 */
export async function buildDesignView(entry: string, name: string) {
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
        entry: NodePath.join(webSource, "components/design", entry),
        name,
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
