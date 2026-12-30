import { expect, it, vi } from "vite-plus/test";

import { terminalKeysInOrder } from "./TerminalKeys";

vi.mock("react-native", () => ({ Pressable: () => null, ScrollView: () => null }));
vi.mock("../NdIcon", () => ({ NdIcon: () => null }));
vi.mock("../NdText", () => ({ NdText: () => null }));

it("puts the keys of the design first and loses none", () => {
  const keys = ["up", "down", "left", "esc", "ctrl", "alt", "tab", "slash", "dash"].map((key) => ({
    key,
  }));
  const { first, rest } = terminalKeysInOrder(keys);
  expect(first.map(({ key }) => key)).toEqual([
    "esc",
    "tab",
    "ctrl",
    "up",
    "down",
    "slash",
    "dash",
  ]);
  expect(rest.map(({ key }) => key)).toEqual(["left", "alt"]);
});
