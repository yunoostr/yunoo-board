import { describe, expect, it } from "@effect/vitest";

import { savedLanguage } from "./locales";

describe("savedLanguage", () => {
  it("follows the device when nothing is saved", () => {
    expect(savedLanguage(undefined)).toBe("system");
  });

  it("keeps a saved choice", () => {
    expect(savedLanguage("fr")).toBe("fr");
  });
});
