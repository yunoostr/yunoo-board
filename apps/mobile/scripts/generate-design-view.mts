import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { buildDesignView } from "../../web/vite/designView.ts";

const mobileRoot = NodePath.resolve(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)), "..");

/** The web editor's own drawing for the WebView: a script that defines `YunooDesign`, and its fonts. */
export const buildPhoneDesign = () => buildDesignView("phone/phoneMain.tsx", "YunooDesign");

/** Writes them where Metro reads them. */
export async function generateDesignView() {
  const root = NodePath.join(mobileRoot, ".generated", "design-view");
  await NodeFSP.mkdir(root, { recursive: true });
  for (const [file, contents] of [
    ["index.js", `module.exports = ${JSON.stringify(await buildPhoneDesign())};\n`],
    ["package.json", '{"main":"index.js"}\n'],
  ] as const) {
    const destination = NodePath.join(root, file);
    const previous = await NodeFSP.readFile(destination, "utf8").catch(() => null);
    if (previous !== contents) await NodeFSP.writeFile(destination, contents);
  }
}
