import { BotId, type BotSecret, type BotSecretAccess, BotSecretId } from "@yunoo/contracts";
import { expect, it } from "vite-plus/test";

import { pastedVariable, secretsOfBot, variableNameOf } from "./botSecrets.ts";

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
