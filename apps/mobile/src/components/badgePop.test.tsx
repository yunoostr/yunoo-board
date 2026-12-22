import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vite-plus/test";

import type { BouilleState } from "@yunoo/client-runtime/bouille/drawing";
import { useBadgePop } from "./badgePop";

const seen: Array<boolean> = [];

function Face(props: { identity: string; state: BouilleState }) {
  seen.push(useBadgePop(props.identity, props.state));
  return null;
}

const mount = () => {
  const root = createRoot(document.createElement("div"));
  const show = (identity: string, state: BouilleState) =>
    act(() => root.render(<Face identity={identity} state={state} />));
  return { show, pop: () => seen.at(-1), unmount: () => act(() => root.unmount()) };
};

it("pops when the same bot changes to a shown state, never on first show nor to idle", () => {
  const face = mount();
  face.show("forge", "working");
  expect(face.pop()).toBe(false);
  face.show("forge", "waiting");
  expect(face.pop()).toBe(true);
  face.show("forge", "idle");
  expect(face.pop()).toBe(false);
  face.unmount();
});

it("does not pop when a recycled row starts showing another bot", () => {
  const face = mount();
  face.show("forge", "working");
  face.show("scout", "waiting");
  expect(face.pop()).toBe(false);
  // The new bot's own changes still pop.
  face.show("scout", "done");
  expect(face.pop()).toBe(true);
  face.unmount();
});
