import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import { build } from "vite-plus";

const mobileRoot = NodePath.resolve(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)), "..");

const streams = { Device: "devices", Preview: "browser" } as const;
type StreamName = keyof typeof streams;

const streamStem = (name: StreamName) => `${name.toLowerCase()}-stream`;

/** Builds the script that defines the `Yunoo<name>Stream` global the WebView document starts. */
export async function buildStreamScript(name: StreamName) {
  const result = await build({
    configFile: false,
    logLevel: "silent",
    build: {
      write: false,
      target: "es2022",
      minify: true,
      lib: {
        entry: NodePath.join(
          mobileRoot,
          "src/features",
          streams[name],
          `${streamStem(name)}.browser.ts`,
        ),
        name: `Yunoo${name}Stream`,
        formats: ["iife"],
      },
    },
  });
  const bundles = Array.isArray(result) ? result : [result];
  const chunk = bundles
    .flatMap((bundle) => ("output" in bundle ? bundle.output : []))
    .find((output) => output.type === "chunk");
  if (!chunk) throw new Error(`${name} build did not emit a script.`);
  return chunk.code;
}

async function generateStreamScript(name: StreamName) {
  const code = await buildStreamScript(name);
  const root = NodePath.join(mobileRoot, ".generated", streamStem(name));
  await NodeFSP.mkdir(root, { recursive: true });
  for (const [file, contents] of [
    ["index.js", `module.exports = ${JSON.stringify(code)};\n`],
    ["package.json", '{"main":"index.js"}\n'],
  ] as const) {
    const destination = NodePath.join(root, file);
    const previous = await NodeFSP.readFile(destination, "utf8").catch(() => null);
    if (previous !== contents) await NodeFSP.writeFile(destination, contents);
  }
}

export const generateDeviceStreamScript = () => generateStreamScript("Device");
export const generatePreviewStreamScript = () => generateStreamScript("Preview");
