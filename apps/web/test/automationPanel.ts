import { page, userEvent } from "vite-plus/test/browser";
import { expect } from "vite-plus/test";

import { act } from "./render";

/** What a person sees there, fields included; not what is folded away. */
export const seenIn = (region: Element | null) =>
  region instanceof HTMLElement
    ? [
        region.innerText,
        ...[...region.querySelectorAll("input, textarea")].flatMap((field) =>
          (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) &&
          field.checkVisibility()
            ? [field.value]
            : [],
        ),
        ...[...region.querySelectorAll<HTMLElement>("[aria-pressed=true]")].map(
          (toggle) => `pressed ${toggle.innerText}`,
        ),
      ].join("\n")
    : "";

/** A step's card, by the start of its title: its kind and its state are said before it. */
export const cardOf = (within: Pick<typeof page, "getByRole">, title: RegExp) =>
  within.getByRole("button", { name: new RegExp(`^(?!Add a step|Rename ).*${title.source}`) });

/** Opens a step from its card on the canvas; "trigger" for what starts it. */
export const openCard = (step: string) =>
  act(() => document.querySelector<HTMLElement>(`[data-step="${step}"]`)?.click());

export const openedPanel = async () => {
  const panel = page.getByRole("complementary", { name: "Settings of the step" });
  await expect.element(panel).toBeVisible();
  return panel.element();
};

/** Puts words in a field in one change, with no wait for the browser: it works on fake timers. */
export const typeAtOnce = (field: Element, words: string) => {
  const { set } = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value") ?? {};
  set?.call(field, words);
  field.dispatchEvent(new Event("input", { bubbles: true }));
};

/** Types in every place of the panel that takes text, and checks that none of them took it. */
export const typesNothing = async (panel: Element) => {
  const zones = [...panel.querySelectorAll('input, textarea, [role="textbox"], [contenteditable]')];
  expect(zones.length).toBeGreaterThan(0);
  const before = seenIn(panel);
  for (const zone of zones.filter((each) => each.checkVisibility())) {
    await userEvent.click(zone, { force: true });
    await userEvent.keyboard("zz");
    expect(seenIn(panel)).toBe(before);
  }
};
