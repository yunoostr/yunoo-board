/** The written code as a page makes it, for tests. */
import * as React from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { commands } from "vite-plus/test/browser";

export const ofHtml = (code: string): HTMLElement =>
  new DOMParser().parseFromString(code, "text/html").body.firstElementChild as HTMLElement;

/** Compiled and run: what a project of React would show. */
export async function ofReact(code: string): Promise<HTMLElement> {
  const compiled = new Blob([await commands.compiledJsx(code)], { type: "text/javascript" });
  const url = URL.createObjectURL(compiled);
  Object.assign(globalThis, { React });
  try {
    const written: { readonly default: React.ComponentType } = await import(/* @vite-ignore */ url);
    const page = document.createElement("div");
    const root = createRoot(page);
    flushSync(() => root.render(React.createElement(written.default)));
    const made = page.firstElementChild!.cloneNode(true) as HTMLElement;
    root.unmount();
    return made;
  } finally {
    URL.revokeObjectURL(url);
  }
}
