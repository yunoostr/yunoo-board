import { assert, describe, it } from "@effect/vitest";

import { appAccountName, appAccountOrder } from "./appAccountName.ts";

const account = (id: string, day: number, label: string | null = null) => ({
  id,
  label,
  connectedAt: `2026-12-0${day}T00:00:00.000Z`,
});
const names = (...labels: ReadonlyArray<string | null>) => {
  const accounts = labels.map((label, index) => account(`ca_${index}`, index + 1, label));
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
    assert.isNull(appAccountName("ca_9", [account("ca_1", 1)]));
  });

  it("numbers from the oldest, so an account added later moves no other", () => {
    const [old, recent] = [account("ca_z", 1), account("ca_b", 2)];
    const added = account("ca_a", 3);
    const listed = [added, recent, old];
    const numbers = (accounts: typeof listed) =>
      [old, recent].map(({ id }) => appAccountName(id, accounts)?.number);
    assert.deepStrictEqual(numbers([recent, old]), [1, 2]);
    assert.deepStrictEqual(numbers(listed), [1, 2]);
    assert.strictEqual(appAccountName(added.id, listed)?.number, 3);
    assert.deepStrictEqual(listed.toSorted(appAccountOrder), [old, recent, added]);
  });

  it("orders accounts of the same moment by their id, however they are listed", () => {
    const [a, b] = [account("ca_a", 1), account("ca_b", 1)];
    for (const listed of [
      [a, b],
      [b, a],
    ]) {
      assert.deepStrictEqual(listed.toSorted(appAccountOrder), [a, b]);
      assert.strictEqual(appAccountName("ca_b", listed)?.number, 2);
    }
  });
});
