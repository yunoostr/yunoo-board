import { expect, it } from "vite-plus/test";

import { pastedVariable, variableNameOf } from "./botSecrets.ts";

it("writes a name as a variable", () => {
  expect(variableNameOf("shop api-key")).toBe("SHOP_API_KEY");
});

it("splits a pasted variable, and nothing else", () => {
  const cases = [
    ["SHOP_KEY=abc=def==", { name: "SHOP_KEY", value: "abc=def==" }],
    ["export shop_key = 'a b'\n", { name: "SHOP_KEY", value: "a b" }],
    ['SHOP_KEY="abc"', { name: "SHOP_KEY", value: "abc" }],
    // A value of its own, which may end with its padding.
    ["c2hvcA==", null],
    ["c2hvcGs=", null],
    ["SHOP_KEY", null],
    ['SHOP_KEY=""', null],
    ["A=1\nB=2", null],
  ] as const;
  for (const [text, found] of cases) expect(pastedVariable(text), text).toEqual(found);
});
