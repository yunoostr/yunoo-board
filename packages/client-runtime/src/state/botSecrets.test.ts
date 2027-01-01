import { BotId, type BotSecret, type BotSecretAccess, BotSecretId } from "@yunoo/contracts";
import { expect, it } from "vite-plus/test";

import { readPastedName, secretsOfBot, variableNameOf } from "./botSecrets.ts";

const AT = "2027-01-01T00:00:00.000Z";
const felix = BotId.make("felix");
const some = (...ids: ReadonlyArray<string>): BotSecretAccess => ({
  type: "some",
  bots: ids.map((id) => ({ id: BotId.make(id), since: AT })),
});
const secret = (id: string, name: string, access: BotSecretAccess): BotSecret => ({
  id: BotSecretId.make(id),
  name,
  description: "",
  access,
  version: 1,
  createdAt: AT,
  valueChangedAt: AT,
  value: "kept",
  overriddenFor: [],
});

it("lists a bot's own keys, then the shared ones, then those for all", () => {
  const keys = [
    secret("all", "A_KEY", { type: "all" }),
    secret("shared", "B_KEY", some("felix", "nour")),
    secret("none", "C_KEY", { type: "none" }),
    secret("other", "D_KEY", some("nour")),
    secret("own", "E_KEY", some("felix")),
  ];
  expect(secretsOfBot(keys, felix).map((key) => key.id)).toEqual(["own", "shared", "all"]);
});

it("leaves out the key for all that the bot's own of the same name replaces", () => {
  const keys = [
    secret("all", "shop_key", { type: "all" }),
    secret("own", "SHOP_KEY", some("felix")),
  ];
  expect(secretsOfBot(keys, felix).map((key) => key.id)).toEqual(["own"]);
  expect(secretsOfBot(keys, BotId.make("nour")).map((key) => key.id)).toEqual(["all"]);
});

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
