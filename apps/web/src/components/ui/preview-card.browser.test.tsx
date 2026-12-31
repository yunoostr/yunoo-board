import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { act, fakeTimers, render } from "../../../test/render";
import { PREVIEW_CARD_TIMING, PreviewCard } from "./preview-card";

const { open, openNext, warm, close } = PREVIEW_CARD_TIMING;

const cards = (names: ReadonlyArray<string> = ["one", "two"]) => (
  <div style={{ paddingTop: 200 }}>
    {names.map((name) => (
      <span key={name}>
        <PreviewCard
          trigger={
            <a href={`#${name}`} style={{ marginInlineEnd: 40 }}>
              {name}
            </a>
          }
        >
          <div style={{ width: 200, height: 80 }}>Card {name}</div>
        </PreviewCard>
      </span>
    ))}
  </div>
);

let started = 0;
/** Each test starts well after the last one closed a card. */
const cardTimers = () => {
  const timers = fakeTimers();
  vi.advanceTimersByTime((started += 60_000));
  return timers;
};

const point = (element: Element, type: "pointerover" | "pointerout" | "pointerdown") =>
  act(() => {
    const box = element.getBoundingClientRect();
    element.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        pointerType: "mouse",
        clientX: box.left + box.width / 2,
        clientY: box.top + box.height / 2,
      }),
    );
  });
const wait = (duration: number) => act(() => void vi.advanceTimersByTime(duration));
const shown = () =>
  [...document.querySelectorAll('[data-slot="preview-card-popup"][data-open]')].map(
    (popup) => popup.textContent,
  );
const link = (name: string) => page.getByRole("link", { name }).element();

it("opens after a rest, closes after a grace, and goes from one to the next at once", async () => {
  using _timers = cardTimers();
  await using _screen = await render(cards());

  await point(link("one"), "pointerover");
  await wait(open - 1);
  expect(shown()).toEqual([]);
  await wait(1);
  expect(shown()).toEqual(["Card one"]);
  const popup = () => document.querySelector('[data-slot="preview-card-popup"][data-open]')!;
  expect(popup().hasAttribute("data-swap")).toBe(false);

  await point(link("one"), "pointerout");
  await wait(close - 1);
  expect(shown()).toEqual(["Card one"]);
  await point(link("two"), "pointerover");
  await wait(openNext);
  // It takes the first one's place, so it does not grow again.
  expect(shown()).toEqual(["Card two"]);
  expect(popup().hasAttribute("data-swap")).toBe(true);

  await point(link("two"), "pointerout");
  await wait(close);
  expect(shown()).toEqual([]);
  await wait(warm);
  await point(link("one"), "pointerover");
  await wait(openNext);
  expect(shown()).toEqual([]);
});

it("mounts nothing of a card the pointer only crosses", async () => {
  using _timers = cardTimers();
  await using _screen = await render(cards());
  await point(link("one"), "pointerover");
  await wait(open - 50);
  await point(link("one"), "pointerout");
  await wait(open);
  expect(document.querySelector('[data-slot="preview-card-popup"]')).toBeNull();
});

it("stays while the pointer is on the card", async () => {
  using _timers = cardTimers();
  await using _screen = await render(cards());
  await point(link("one"), "pointerover");
  await wait(open);
  await point(link("one"), "pointerout");
  await point(page.getByText("Card one").element(), "pointerover");
  await wait(close * 3);
  expect(shown()).toEqual(["Card one"]);
});

it("goes with a press, a scroll, and the trigger itself", async () => {
  using _timers = cardTimers();
  await using screen = await render(cards());
  const openOne = async () => {
    await point(link("one"), "pointerout");
    await point(link("one"), "pointerover");
    await wait(open);
    expect(shown()).toEqual(["Card one"]);
  };
  await openOne();
  await point(link("one"), "pointerdown");
  expect(shown()).toEqual([]);
  await openOne();
  await act(() => window.dispatchEvent(new WheelEvent("wheel", { deltaY: 40 })) as never);
  expect(shown()).toEqual([]);
  await openOne();
  await screen.rerender(cards(["two"]));
  await wait(open);
  expect(shown()).toEqual([]);
  // The next one waits its turn as usual: nothing is left open behind.
  await point(link("two"), "pointerover");
  await wait(open + warm);
  expect(shown()).toEqual(["Card two"]);
});

it("opens at once for the keyboard, and Escape closes it", async () => {
  await using _screen = await render(cards());
  await userEvent.tab();
  await vi.waitFor(() => expect(shown()).toEqual(["Card one"]));
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(shown()).toEqual([]));
  expect(document.activeElement).toBe(link("one"));
  await userEvent.tab();
  await vi.waitFor(() => expect(shown()).toEqual(["Card two"]));
});

it("opens the next one when the pointer stops on it on the way to the open card", async () => {
  using _timers = cardTimers();
  await using _screen = await render(
    <div style={{ paddingTop: 200, width: 200 }}>{cards(["one", "two"])}</div>,
  );
  await point(link("one"), "pointerover");
  await wait(open);
  await point(link("one"), "pointerout");
  // Between the first link and its card, which is above both.
  await act(() => {
    const box = link("one").getBoundingClientRect();
    const card = document.querySelector('[data-slot="preview-card-popup"]')!;
    const { left, width } = card.getBoundingClientRect();
    link("two").dispatchEvent(
      new PointerEvent("pointerover", {
        bubbles: true,
        pointerType: "mouse",
        clientX: left + width / 2,
        clientY: box.top,
      }),
    );
  });
  await wait(close - 1);
  expect(shown()).toEqual(["Card one"]);
  await wait(1);
  expect(shown()).toEqual(["Card two"]);
});

it("stays when a link loses the focus to the card's own button", async () => {
  using _timers = cardTimers();
  await using _screen = await render(cards());
  const one = link("one") as HTMLElement;
  // A click left the focus on the link; the card then opened under the pointer.
  await act(() => one.focus({ focusVisible: false } as FocusOptions));
  await point(one, "pointerover");
  await wait(open);
  await point(one, "pointerout");
  await point(page.getByText("Card one").element(), "pointerover");
  await act(() => one.blur());
  await wait(close * 3);
  expect(shown()).toEqual(["Card one"]);
  // The keyboard's own card still goes with the focus.
  await point(one, "pointerdown");
  await act(() => (link("two") as HTMLElement).focus({ focusVisible: true } as FocusOptions));
  expect(shown()).toEqual(["Card two"]);
  await act(() => (link("two") as HTMLElement).blur());
  await wait(close);
  expect(shown()).toEqual([]);
});
