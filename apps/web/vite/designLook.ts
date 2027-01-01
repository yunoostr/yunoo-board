// @effect-diagnostics nodeBuiltinImport:off -- build tooling, outside the Effect runtime.
import * as NodeCrypto from "node:crypto";
import type { Plugin } from "vite-plus";

import { buildDesignView } from "./designView.ts";

/**
 * The page in which the server's browser draws an element for a bot. It holds all it needs, runs one
 * script, its own, and may reach nothing: a text of a design can neither run nor call anywhere.
 */
export async function buildDesignLook() {
  const { DESIGN_LOOK_SLOT } = await import("@yunoo/shared/designLook");
  const view = await buildDesignView("look/lookMain.tsx", "YunooDesignLook");
  const script = view.script.replace(/<\/script/gi, "<\\/script");
  const hash = NodeCrypto.createHash("sha256").update(script).digest("base64");
  const policy = [
    "default-src 'none'",
    `script-src 'sha256-${hash}'`,
    "style-src 'unsafe-inline'",
    "img-src blob:",
    "font-src data:",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><style>${view.fonts}</style></head><body><script type="application/json" id="drawing">${DESIGN_LOOK_SLOT}</script><script>${script}</script></body></html>`;
}

/** Puts that page beside the web app, which goes wherever the server does. */
export function designLookPlugin(): Plugin {
  // Made once: a build that watches would spend seconds on it at each change.
  let made: ReturnType<typeof buildDesignLook> | undefined;
  return {
    name: "yunoo:design-look",
    apply: "build",
    async generateBundle() {
      const { DESIGN_LOOK_FILE } = await import("@yunoo/shared/designLook");
      made ??= buildDesignLook();
      this.emitFile({ type: "asset", fileName: DESIGN_LOOK_FILE, source: await made });
    },
  };
}
