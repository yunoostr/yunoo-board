import { expect, it } from "vite-plus/test";

import { maxSheetContentHeight } from "./sheet-space";

const windowHeight = 844;
const insets = { top: 47, bottom: 34 };

it("leaves the system its bottom inset once, on both platforms", () => {
  for (const platform of ["ios", "android"]) {
    expect(maxSheetContentHeight({ platform, windowHeight, insets, keyboardHeight: 0 })).toBe(739);
  }
});

it("gives up the room the keyboard takes above the bottom inset", () => {
  // The same keyboard, 336 high from the edge of the screen.
  const ios = { platform: "ios", keyboardHeight: 336 };
  const android = { platform: "android", keyboardHeight: 336 - insets.bottom };
  for (const keyboard of [ios, android]) {
    expect(maxSheetContentHeight({ ...keyboard, windowHeight, insets })).toBe(437);
  }
});
