import { DesignElementId, type DesignElement } from "@yunoo/contracts";
import type { DesignPhoneCommand, DesignPhoneNews } from "@yunoo/shared/designPhone";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../../test/render";
import { DRAWING_RULES } from "../export/drawingRules";
import { PhoneDesign } from "./PhoneDesign";
import { phoneHost } from "./phoneHost";

const element = (
  id: string,
  type: string,
  parent: string | null,
  props: DesignElement["props"] = {},
  version = 1,
): DesignElement => ({
  id: DesignElementId.make(id),
  parentId: parent === null ? null : DesignElementId.make(parent),
  order: "a0",
  type,
  version,
  props: { name: id, ...props },
});
const solid = (color: string) => ({
  fills: { base: { order: "a0", kind: "solid", color } },
});
const box = { y: 0, width: 390, height: 844 };
const elements = [
  element("page", "page", null),
  element("home", "frame", "page", { ...box, x: 0, ...solid("#0f5c5a") }),
  element("map", "frame", "page", { ...box, x: 450, ...solid("#a9d3cf") }),
  element("title", "text", "map", {
    x: 20,
    y: 60,
    width: 300,
    height: 60,
    runs: { base: { order: "a0", text: "Low tide <b onclick=x>now</b>" } },
  }),
];

const open = async () => {
  await page.viewport(390, 700);
  const heard: Array<DesignPhoneNews> = [];
  const host = phoneHost((message) => void heard.push(JSON.parse(message)), vi.fn());
  const tell = (command: DesignPhoneCommand) => host.receive(JSON.stringify(command));
  const draw = (changed: ReadonlyArray<DesignElement>, isWhole = false) =>
    tell({ type: "drawing", isWhole, isLast: true, elements: changed, deleted: [] });
  const screen = await render(
    <>
      <style>{`${DRAWING_RULES} [data-design-phone]{position:fixed;inset:0;overflow:hidden;touch-action:none}[data-design-phone]>div{position:absolute;top:0;left:0;transform-origin:0 0}`}</style>
      <PhoneDesign host={host} />
    </>,
    { router: false },
  );
  const surface = screen.container.querySelector<HTMLElement>("[data-design-phone]")!;
  // Pointers that are made up cannot be captured.
  surface.setPointerCapture = () => {};
  const shown = () => heard.findLast((news) => news.type === "shown");
  /** Fingers that start at `from` and are lifted at `to`, after a while without moving. */
  const drag = (...fingers: ReadonlyArray<{ from: [number, number]; to: [number, number] }>) => {
    const send = (type: string, pointerId: number, [clientX, clientY]: [number, number]) =>
      surface.dispatchEvent(
        new PointerEvent(type, { pointerId, clientX, clientY, bubbles: true, isPrimary: true }),
      );
    fingers.forEach(({ from }, id) => send("pointerdown", id, from));
    fingers.forEach(({ to }, id) => send("pointermove", id, to));
    fingers.forEach(({ to }, id) => send("pointerup", id, to));
  };
  const at = (id: string) =>
    screen.container.querySelector(`[data-design-element="${id}"]`)!.getBoundingClientRect();
  return Object.assign(screen, { heard, tell, draw, drag, shown, at });
};

it("goes from screen to screen under a finger, and to the one that the app names", async () => {
  await using phone = await open();
  phone.draw(elements, true);
  await expect.poll(phone.shown).toMatchObject({
    pageId: "page",
    screens: [{ id: "home" }, { id: "map" }],
    screenId: "home",
  });
  phone.drag({ from: [300, 300], to: [100, 304] });
  await expect.poll(phone.shown).toMatchObject({ screenId: "map" });
  // In the middle of the phone, whole.
  await expect.poll(() => Math.round(phone.at("map").left + phone.at("map").width / 2)).toBe(195);
  expect(phone.at("map").height).toBeLessThan(700);
  phone.tell({ type: "show", pageId: "page", screenId: "home" });
  await expect.poll(phone.shown).toMatchObject({ screenId: "home" });
  phone.tell({ type: "try", isTrying: true });
  await expect.poll(() => Math.round(phone.at("home").width)).toBe(390);
});

it("zooms between two fingers, and shows what a bot draws meanwhile", async () => {
  await using phone = await open();
  phone.draw(elements, true);
  phone.tell({ type: "show", pageId: "page", screenId: "map" });
  await expect.poll(() => Math.round(phone.at("map").left + phone.at("map").width / 2)).toBe(195);
  const before = phone.at("map").width;
  phone.drag({ from: [170, 300], to: [120, 300] }, { from: [220, 300], to: [270, 300] });
  await expect.poll(() => phone.at("map").width / before).toBeGreaterThan(1.9);
  const zoomed = phone.at("map").width;
  // A text is a text, whatever is written in it.
  await expect
    .element(phone.getByText("Low tide <b onclick=x>now</b>", { exact: true }))
    .toBeInTheDocument();
  const written = { runs: { base: { order: "a0", text: "High tide" } } };
  phone.draw([element("title", "text", "map", { ...elements[3]!.props, ...written }, 2)]);
  await expect.element(phone.getByText("High tide", { exact: true })).toBeInTheDocument();
  expect(phone.at("map").width).toBe(zoomed);
});

it("says what a finger pressed, even beside a tiny element, and outlines what the app names", async () => {
  await using phone = await open();
  const icon = { x: 300, y: 700, width: 6, height: 6, ...solid("#ff7a4a") };
  phone.draw([...elements, element("icon", "rectangle", "map", icon)], true);
  phone.tell({ type: "show", pageId: "page", screenId: "map" });
  await expect.poll(() => Math.round(phone.at("map").left + phone.at("map").width / 2)).toBe(195);
  const pressed = () => phone.heard.findLast((news) => news.type === "pressed");
  const press = (x: number, y: number) => phone.drag({ from: [x, y], to: [x, y] });
  const middleOf = ({ left, top, width, height }: DOMRect) =>
    [left + width / 2, top + height / 2] as const;
  const [x, y] = middleOf(phone.at("icon"));
  press(x + 14, y);
  expect(pressed()).toMatchObject({ elementId: "icon", at: { x: 1 }, pinId: null });
  press(x - 60, y);
  expect(pressed()).toMatchObject({ elementId: "map" });

  const pins = [{ id: "one", elementId: "title", at: { x: 1, y: 0.5 }, number: 1 }];
  phone.tell({ type: "marks", selectedId: "icon", isWriting: false, pins });
  await expect.element(phone.getByText("1", { exact: true })).toBeInTheDocument();
  const title = phone.at("title");
  press(title.right + 12, title.top + title.height / 2 - 12);
  expect(pressed()).toMatchObject({ pinId: "one" });
  // A comment is written on it: it comes in the middle, large, and its screen is back after.
  phone.tell({ type: "marks", selectedId: "icon", isWriting: true, pins });
  await expect.poll(() => Math.round(phone.at("icon").width)).toBe(18);
  await expect.poll(() => middleOf(phone.at("icon")).map(Math.round)).toEqual([195, 350]);
  const outline = phone.container.querySelector("[data-design-selected]")!;
  expect(Math.round(outline.getBoundingClientRect().width)).toBe(18);
  phone.tell({ type: "marks", selectedId: null, isWriting: false, pins });
  await expect.poll(() => Math.round(phone.at("map").left + phone.at("map").width / 2)).toBe(195);
});
