import { DesignElementId, type DesignElement } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { designTree } from "../designTree";
import {
  atRest,
  atRestNow,
  currentScreen,
  type PhoneScreen,
  phoneScreens,
  released,
} from "./phoneScreens";

const size = { width: 390, height: 700 };
const still = { x: 0, y: 0 };
const screen = (id: string, x: number, y: number, height = 844): PhoneScreen => ({
  id,
  name: id,
  rect: { x, y, width: 390, height },
});
const view = (screens: ReadonlyArray<PhoneScreen>, currentId: string, isTrying = false) => ({
  screens,
  currentId,
  size,
  isTrying,
  focus: null,
});
/** Where a screen rests once a finger moved the drawing by this much, in pixels. */
const after = (shown: ReturnType<typeof view>, x: number, y: number, zoomed = 1) => {
  const rest = atRest(currentScreen(shown), shown);
  const zoom = rest.zoom * zoomed;
  return released(shown, { x: rest.x - x / zoom, y: rest.y - y / zoom, zoom }, still);
};

it("reads the frames of a page row by row, and takes a page without one as a whole", () => {
  const element = (id: string, type: string, parent: string | null, x = 0, y = 0) =>
    ({
      id: DesignElementId.make(id),
      parentId: parent === null ? null : DesignElementId.make(parent),
      order: "a0",
      type,
      version: 1,
      props: { x, y, width: 390, height: 844 },
    }) satisfies DesignElement;
  const screensOf = (...elements: ReadonlyArray<DesignElement>) => {
    const page = element("page", "page", null);
    const all = new Map([page, ...elements].map((each) => [each.id as string, each]));
    return phoneScreens(designTree(all, "page", 0));
  };
  const read = screensOf(
    element("under", "frame", "page", 0, 1000),
    element("second", "frame", "page", 450, 30),
    element("first", "frame", "page", 0, 0),
    element("note", "text", "page", 900, 0),
  );
  expect(read.map(({ id }) => id)).toEqual(["first", "second", "under"]);
  const whole = screensOf(element("a", "rectangle", "page"), element("b", "ellipse", "page", 400));
  expect(whole).toEqual([{ id: "", name: null, rect: { x: 0, y: 0, width: 790, height: 844 } }]);
  expect(screensOf()).toEqual([]);
});

describe("a finger that lets go", () => {
  const row = [screen("one", 0, 0), screen("two", 450, 0), screen("three", 0, 1000)];

  it("goes to the screen it uncovered, or back when it did not go far", () => {
    expect(after(view(row, "one"), -150, 0).id).toBe("two");
    expect(after(view(row, "one"), -30, 0).id).toBe("one");
    expect(after(view(row, "two"), 150, 0).id).toBe("one");
    expect(after(view(row, "one"), 0, -200).id).toBe("three");
    // Nothing is before the first.
    const back = after(view(row, "one"), 150, 0);
    expect(back).toEqual({ id: "one", camera: atRest(row[0]!, view(row, "one")) });
    // After the last of a row comes the first of the next one.
    expect(after(view(row, "two"), -150, 0).id).toBe("three");
  });

  it("moves within a screen that is larger than the phone", () => {
    const long = [screen("long", 0, 0, 5000), screen("next", 450, 0)];
    const rest = atRest(long[0]!, view(long, "long"));
    // From its top, as wide as the phone.
    expect(rest.y - size.height / 2 / rest.zoom).toBeLessThan(0);
    const down = after(view(long, "long"), 0, -300);
    expect(down.id).toBe("long");
    expect(down.camera.y).toBeCloseTo(rest.y + 300 / rest.zoom);
    const zoomed = after(view(row, "one"), -40, 0, 3);
    expect(zoomed.id).toBe("one");
    expect(zoomed.camera.zoom).toBeCloseTo(atRest(row[0]!, view(row, "one")).zoom * 3);
  });

  it("tries a screen at the width of the phone, with the next one after it", () => {
    const trying = view(row, "one", true);
    expect(atRest(row[0]!, trying).zoom).toBe(1);
    expect(after(trying, -150, 0)).toEqual({ id: "two", camera: atRest(row[1]!, trying) });
  });
});

it("shows what a comment is written on large, and a tiny element not too large", () => {
  const shown = view([screen("one", 0, 0)], "one");
  const card = { x: 20, y: 500, width: 350, height: 300 };
  const { x, y, zoom } = atRestNow({ ...shown, size: { width: 390, height: 300 }, focus: card });
  expect([x, y]).toEqual([195, 650]);
  expect(card.width * zoom).toBeLessThanOrEqual(390);
  expect(card.height * zoom).toBeCloseTo(276);
  const icon = { x: 20, y: 20, width: 12, height: 12 };
  expect(atRestNow({ ...shown, focus: icon }).zoom).toBe(3);
  expect(atRestNow(shown)).toEqual(atRest(shown.screens[0]!, shown));
});
