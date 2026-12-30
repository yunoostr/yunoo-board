import { expect, it } from "vite-plus/test";

import { messageMenuTop } from "./messageMenuPlacement";

const screen = { aboveMessage: 62, menuHeight: 300, areaTop: 110, areaBottom: 800 };

it("puts the menu's copy of the message on the message", () => {
  expect(messageMenuTop({ ...screen, messageTop: 400 })).toBe(338);
});

it("keeps the whole menu between the header and the bottom of the screen", () => {
  expect(messageMenuTop({ ...screen, messageTop: 60 })).toBe(110);
  // A long reply can start far above the screen.
  expect(messageMenuTop({ ...screen, messageTop: -2000 })).toBe(110);
  expect(messageMenuTop({ ...screen, messageTop: 780 })).toBe(500);
});

it("lets a menu taller than the screen start under the header", () => {
  expect(messageMenuTop({ ...screen, menuHeight: 900, messageTop: 400 })).toBe(110);
});
