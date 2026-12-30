import { expect, it } from "vite-plus/test";

import { ownsShortcut } from "./ownShortcuts";

it("leaves a part of the app its own shortcuts, but not in its text fields", () => {
  document.body.innerHTML = `
    <div data-own-shortcuts="mod+d mod+shift+l"><button></button><input /></div><p></p>`;
  const owned = (selector: string, init: KeyboardEventInit) => {
    let isOwned: boolean | null = null;
    const listen = (event: KeyboardEvent) => {
      isOwned = ownsShortcut(event);
    };
    window.addEventListener("keydown", listen, { once: true, capture: true });
    document.querySelector(selector)!.dispatchEvent(new KeyboardEvent("keydown", init));
    return isOwned;
  };
  expect(owned("button", { key: "d", ctrlKey: true })).toBe(true);
  expect(owned("button", { key: "D", metaKey: true })).toBe(true);
  expect(owned("button", { key: "L", ctrlKey: true, shiftKey: true })).toBe(true);
  expect(owned("button", { key: "l", ctrlKey: true })).toBe(false);
  expect(owned("input", { key: "d", ctrlKey: true })).toBe(false);
  expect(owned("p", { key: "d", ctrlKey: true })).toBe(false);
  document.body.innerHTML = "";
});
