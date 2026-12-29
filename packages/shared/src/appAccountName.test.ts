import { assert, describe, it } from "@effect/vitest";

import { appAccountName } from "./appAccountName.ts";

const names = (...labels: ReadonlyArray<string | null>) => {
  const accounts = labels.map((label, index) => ({ id: `ca_${index}`, label }));
  return accounts.map(({ id }) => appAccountName(id, accounts));
};

describe("appAccountName", () => {
  it("numbers an account only when its label does not tell it apart", () => {
    assert.deepStrictEqual(names(null), [{ label: null }]);
    assert.deepStrictEqual(names("pro", null), [{ label: "pro" }, { label: null, number: 2 }]);
    assert.deepStrictEqual(names("", "pro"), [{ label: null, number: 1 }, { label: "pro" }]);
    assert.deepStrictEqual(names("pro", "home", "pro"), [
      { label: "pro", number: 1 },
      { label: "home" },
      { label: "pro", number: 3 },
    ]);
  });

  it("does not name an account that is not listed", () => {
    assert.isNull(appAccountName("ca_9", [{ id: "ca_1", label: null }]));
  });
});
