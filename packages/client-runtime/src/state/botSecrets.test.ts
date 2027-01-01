import { expect, it } from "vite-plus/test";

import { readPastedName, variableNameOf } from "./botSecrets.ts";

it("writes a name as a variable", () => {
  expect(variableNameOf("shop api-key")).toBe("SHOP_API_KEY");
});

it("splits a pasted variable", () => {
  const cases = [
    ["SHOP_KEY=abc=def==", "SHOP_KEY", "abc=def=="],
    ["export shop_key = 'a b'\n", "SHOP_KEY", "a b"],
    ["shop-key=abc", "SHOP_KEY", "abc"],
    ['SHOP_KEY="abc"', "SHOP_KEY", "abc"],
    ['SHOP_KEY="abc" # prod', "SHOP_KEY", "abc"],
    ["SHOP_KEY='abc'# prod", "SHOP_KEY", "abc"],
    ["SHOP_KEY=abc # prod", "SHOP_KEY", "abc"],
    ["SHOP_KEY=abc#def", "SHOP_KEY", "abc#def"],
    ['SHOP_KEY="a # b"', "SHOP_KEY", "a # b"],
    [String.raw`SHOP_KEY="a\"b"`, "SHOP_KEY", String.raw`a\"b`],
    [
      'SHOP_KEY="-----BEGIN-----\r\nab=\r\n-----END-----"\r\n',
      "SHOP_KEY",
      "-----BEGIN-----\nab=\n-----END-----",
    ],
  ] as const;
  for (const [text, name, value] of cases) {
    expect(readPastedName(text), text).toEqual({ kind: "variable", name, value });
  }
});

it("refuses a pasted text that may hold a value it cannot tell apart", () => {
  const cases = [
    "A_KEY=1\nB_KEY=2",
    'A_KEY="1"\nB_KEY="2"',
    "A_KEY=1 B_KEY=2",
    'A_KEY="1" B_KEY="2"',
    "- SHOP_KEY=abc",
    "SHOP_KEY: abc",
    "# prod\nSHOP_KEY=abc",
    'SHOP_KEY="abc',
    'SHOP_KEY="abc"def',
    'SHOP_KEY=""',
    "SHOP_KEY= # to fill in",
    "SHOP_KEY=",
    "-----BEGIN-----\nabc",
    // A value of its own, with its padding.
    "c2hvcA==",
    "c2hvcGs=",
  ];
  for (const text of cases) expect(readPastedName(text), text).toEqual({ kind: "refused" });
});

it("leaves a pasted name to the field", () => {
  for (const text of ["SHOP_KEY", " shop-api key\n", ""]) {
    expect(readPastedName(text), text).toEqual({ kind: "name" });
  }
});
