import { describe, expect, it } from "vite-plus/test";

import { suggestAccessory } from "./botAccessory.ts";

describe("suggestAccessory", () => {
  it.each([
    ["Web developer", "headphones"],
    ["Code reviewer", "glasses"],
    ["Backend developer", "hardhat"],
    ["Designer", "beret"],
    ["", "glasses"],
    ["Cuisinier", "glasses"],
    ["DÉSIGNER produit", "beret"],
    ["Désigner", "beret"],
    ["Reviewer DESIGN", "beret"],
    ["Développeur web", "headphones"],
    ["Développeur Back-end", "hardhat"],
    ["  WEB DEVELOPER ", "headphones"],
  ] as const)("%s -> %s", (role, expected) => {
    expect(suggestAccessory(role)).toBe(expected);
  });
});
