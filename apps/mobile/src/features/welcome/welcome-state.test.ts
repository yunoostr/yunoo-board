import { expect, it } from "vite-plus/test";

import { showsWelcome } from "./welcome-state";

it("waits for the saved environments before showing the welcome screen", () => {
  expect(showsWelcome(false, 0)).toBe(false);
});

it("shows the welcome screen once the catalog is read and holds no environment", () => {
  expect(showsWelcome(true, 0)).toBe(true);
});

it("never shows the welcome screen when an environment is saved", () => {
  expect(showsWelcome(true, 1)).toBe(false);
  expect(showsWelcome(false, 1)).toBe(false);
});
