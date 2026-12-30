import { withDesignOperations } from "@yunoo/client-runtime/state/design";
import { type DesignElement, type DesignOperation, EnvironmentId } from "@yunoo/contracts";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { ToastProvider } from "~/components/ui/toast";

import { type Drawn, fileOf } from "../../../../test/designFile";
import { render } from "../../../../test/render";
import { DesignEditor } from "../DesignEditor";

const fill = (color: string) => ({ fills: { base: { order: "a0", kind: "solid", color } } });
const screenAt = (x: number, name: string) => ({
  x,
  y: 0,
  width: 200,
  height: 300,
  name,
  ...fill("#ffffff"),
});
const spot = (name: string, more = {}) => ({
  x: 20,
  y: 40,
  width: 160,
  height: 60,
  name,
  ...fill("#2f6b4f"),
  ...more,
});
type Rows = ReadonlyArray<Drawn>;
const SCREENS: Rows = [
  ["today", "page", "frame", screenAt(0, "Today")],
  ["bowl", "page", "frame", screenAt(320, "Bowl")],
  ["basket", "page", "frame", screenAt(640, "Basket")],
  ["see", "today", "rectangle", spot("See the bowl", { link: { to: "bowl" } })],
  [
    "add",
    "bowl",
    "rectangle",
    spot("Add it", { link: { to: "basket", transition: "slide", duration: 60 } }),
  ],
  ["pay", "basket", "rectangle", spot("Pay", { link: { to: "gone" } })],
  ["card", "basket", "rectangle", spot("Card", { y: 140 })],
];

const sent = vi.fn<(operations: ReadonlyArray<DesignOperation>) => void>();
let files = 0;
/** The editor on a file that takes what it is sent, and a hand that deletes the last screen. */
function Edited({ rows, fileKey }: { readonly rows: Rows; readonly fileKey: string }) {
  const [elements, setElements] = useState<ReadonlyMap<string, DesignElement>>(() =>
    fileOf(...rows),
  );
  const change = (operations: ReadonlyArray<DesignOperation>) =>
    setElements((now) => withDesignOperations(now, operations));
  const { id } = elements.get("basket") ?? elements.get("page")!;
  return (
    <ToastProvider>
      <div style={{ display: "flex", width: 1150, height: 640 }}>
        <DesignEditor
          // Its own each time: where a page was left is kept by environment and page.
          environmentId={EnvironmentId.make(fileKey)}
          fileKey={fileKey}
          design={{
            file: { format: 3, revision: 1, elements, batches: [] },
            elements,
            failure: null,
            error: null,
            refresh: () => {},
            change: (operations) => {
              sent(operations);
              change(operations);
            },
            canUndo: false,
            canRedo: false,
            turn: () => null,
          }}
          readOnly={false}
          maximized
          onToggleMaximized={() => {}}
        />
      </div>
      <button
        type="button"
        onClick={() => change([{ type: "delete", id, expectedVersion: 1, seenRevision: 1 }])}
      >
        Someone deletes the basket
      </button>
    </ToastProvider>
  );
}
async function open(rows: Rows = SCREENS) {
  sent.mockClear();
  await page.viewport(1280, 720);
  const screen = await render(<Edited rows={rows} fileKey={`links-${++files}`} />);
  await expect.poll(() => onPage("today")).not.toBeNull();
  return screen;
}
const onPage = (id: string) =>
  document.querySelector<HTMLElement>(`[role="application"] [data-design-element="${id}"]`)!;
const tried = (id: string) =>
  document.querySelector<HTMLElement>(`[data-design-trial] [data-design-element="${id}"]`)!;
const shown = () =>
  document.querySelector("[data-design-trial-screen]")?.getAttribute("data-design-trial-screen");
const button = (name: string | RegExp) => page.getByRole("button", { name, exact: true });
const select = (id: string) => page.elementLocator(onPage(id)).click({ force: true });
const tap = (id: string) => page.elementLocator(tried(id)).click({ force: true });
const middleOf = (element: Element) => {
  const { x, y, width, height } = element.getBoundingClientRect();
  return { clientX: x + width / 2, clientY: y + height / 2 };
};

it("goes through three screens with the mouse, back, and to the same place of the page", async () => {
  await using _ = await open();
  await select("card");
  const before = onPage("card").getBoundingClientRect();
  await button("Try").click();
  await expect.poll(shown).toBe("today");
  await tap("see");
  await expect.poll(shown).toBe("bowl");
  await tap("add");
  await expect.poll(shown).toBe("basket");
  // Nothing opens where there is no link.
  await tap("card");
  expect(shown()).toBe("basket");
  await button("Back to Bowl").click();
  await expect.poll(shown).toBe("bowl");
  await button("Restart").click();
  await expect.poll(shown).toBe("today");
  await expect.element(button(/^Back to/)).not.toBeInTheDocument();
  await button("Quit the trial").click();
  await expect.poll(shown).toBeUndefined();
  expect(onPage("card").getBoundingClientRect()).toEqual(before);
  await expect.element(page.getByRole("region", { name: "Rectangle" })).toBeVisible();
  expect(sent).not.toHaveBeenCalled();
});

it("goes through the screens with the keys alone, and Escape quits", async () => {
  await using _ = await open();
  await button("Try").click();
  await expect.poll(shown).toBe("today");
  await userEvent.keyboard("{Tab}");
  await expect.element(button("See the bowl")).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await expect.poll(shown).toBe("bowl");
  await userEvent.keyboard("{Tab}{Enter}");
  await expect.poll(shown).toBe("basket");
  // A key of the drawing does nothing to it.
  await userEvent.keyboard("{Delete}");
  await userEvent.keyboard("{Escape}");
  await expect.poll(shown).toBeUndefined();
  await expect.element(page.getByRole("application")).toHaveFocus();
  expect(sent).not.toHaveBeenCalled();
});

it("reports a link to a screen that is gone, and goes on", async () => {
  await using _ = await open();
  await expect.element(page.getByRole("img", { name: "This link opens nothing" })).toBeVisible();
  await select("pay");
  await expect
    .element(page.getByText("This screen is not on this page any more: a tap opens nothing."))
    .toBeVisible();

  await button("Try").click();
  await expect.poll(shown).toBe("today");
  await tap("see");
  await expect.poll(shown).toBe("bowl");
  await tap("add");
  await expect.poll(shown).toBe("basket");
  await tap("pay");
  await expect
    .element(page.getByRole("alert").filter({ hasText: "not on this page any more" }))
    .toBeVisible();
  expect(shown()).toBe("basket");

  // Someone deletes the screen that is shown: the one before is.
  await button("Someone deletes the basket").click();
  await expect.poll(shown).toBe("bowl");
});

it("links the selected element to the screen that a hand pulls its arrow to", async () => {
  await using _ = await open();
  await select("card");
  const handle = () => document.querySelector("[data-design-link-handle]")!;
  await expect.poll(handle).not.toBeNull();
  const press = { bubbles: true, cancelable: true, button: 0, buttons: 1 };
  const pointer = { ...press, pointerId: 1, pointerType: "mouse", isPrimary: true };
  // The browser knows no such pointer, so there is nothing to capture.
  handle().setPointerCapture = () => {};
  const move = (type: string, at: { clientX: number; clientY: number }) =>
    handle().dispatchEvent(new PointerEvent(type, { ...pointer, ...at }));
  const aim = () =>
    document.querySelector("[data-design-link-aim]")?.getAttribute("data-design-link-aim");
  const pullTo = async (at: { clientX: number; clientY: number }, over: string) => {
    move("pointerdown", middleOf(handle()));
    await expect.poll(aim).toBe("");
    move("pointermove", at);
    await expect.poll(aim).toBe(over);
    move("pointerup", at);
    await expect.poll(aim).toBeUndefined();
  };
  // Let go beside the screens, it links nothing.
  const { top, bottom } = onPage("bowl").getBoundingClientRect();
  await pullTo({ ...middleOf(onPage("bowl")), clientY: top - (bottom - top) / 10 }, "");
  expect(sent).not.toHaveBeenCalled();
  await pullTo(middleOf(onPage("today")), "today");
  await expect.poll(() => sent.mock.calls.length).toBe(1);
  expect(sent.mock.calls[0]![0]).toMatchObject([
    { type: "update", id: "card", props: { link: { to: "today" } } },
  ]);
  await expect
    .poll(() => document.querySelector('[data-design-screen-link="card"]'))
    .not.toBeNull();
});

it("sets a link in the panel, takes it away, and chooses the first screen", async () => {
  await using _ = await open();
  const said = () => sent.mock.calls.at(-1)?.[0];
  await select("card");
  await button("Link to a screen").click();
  await expect.poll(said).toMatchObject([{ id: "card", props: { link: { to: "today" } } }]);
  await button("Slide").click();
  await expect.poll(said).toMatchObject([{ props: { link: { transition: "slide" } } }]);
  const duration = page.getByRole("textbox", { name: "Duration of the transition" });
  await expect.element(duration).toHaveValue("300 ms");
  await duration.fill("450 ms");
  await userEvent.keyboard("{Enter}");
  await expect.poll(said).toMatchObject([{ props: { link: { duration: 450 } } }]);
  await button("Remove the link").click();
  await expect.poll(said).toMatchObject([{ props: { link: null } }]);

  const startsAt = () =>
    document.querySelector("[data-design-start]")?.getAttribute("data-design-start");
  expect(startsAt()).toBe("today");
  await page
    .elementLocator(document.querySelector('[data-design-label="bowl"]')!)
    .click({ force: true });
  await button("Start the trial here").click();
  await expect.poll(said).toMatchObject([{ id: "page", props: { start: "bowl" } }]);
  await expect.poll(startsAt).toBe("bowl");
  await button("Try").click();
  await expect.poll(shown).toBe("bowl");
});
