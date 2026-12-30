import { describe, expect, it } from "vite-plus/test";

import {
  compareDesignSiblings,
  type DesignSibling,
  isDesignOrderKey,
  placeDesignElements,
} from "./designOrder.ts";

/** Puts one element at `index`, as a client does, and says whether the others kept their order. */
const insert = (siblings: ReadonlyArray<DesignSibling>, index: number, id: string) => {
  const { orders, moved } = placeDesignElements(siblings, index);
  const keys = new Map(moved.map((sibling) => [sibling.id, sibling.order]));
  const next = siblings
    .map((sibling) => ({ ...sibling, order: keys.get(sibling.id) ?? sibling.order }))
    .concat({ id, order: orders[0]! })
    .toSorted(compareDesignSiblings);
  const wanted = siblings.map((sibling) => sibling.id).toSpliced(index, 0, id);
  expect(next.map((sibling) => sibling.id)).toEqual(wanted);
  expect(next.every((sibling) => isDesignOrderKey(sibling.order))).toBe(true);
  return { next, moved };
};

describe("design order keys", () => {
  it("places anywhere without touching the others, and keeps keys short at both ends", () => {
    let siblings: ReadonlyArray<DesignSibling> = [];
    let seed = 7;
    for (let count = 0; count < 600; count++) {
      seed = (seed * 48_271) % 2_147_483_647;
      const spot = [0, count, seed % (count + 1)][count % 3]!;
      const placed = insert(siblings, spot, `e${count}`);
      expect(placed.moved).toEqual([]);
      siblings = placed.next;
    }
    let first: ReadonlyArray<DesignSibling> = [];
    let last: ReadonlyArray<DesignSibling> = [];
    for (let count = 0; count < 5_000; count++) {
      first = [
        { id: `e${count}`, order: placeDesignElements(first, 0).orders[0]! },
        ...first.slice(0, 1),
      ];
      last = [{ id: `e${count}`, order: placeDesignElements(last, last.length).orders[0]! }];
    }
    expect(first[0]!.order.length).toBeLessThan(6);
    expect(last[0]!.order.length).toBeLessThan(6);
  });

  it("gives every sibling a new key when one beside the spot is of another kind", () => {
    for (const keys of [
      ["1", "10", "2", "3"],
      ["a1", "a10", "a2"],
      ["a0", "a00", "a01"],
      ["", "~"],
    ]) {
      const siblings = keys.map((order) => ({ id: `k${order}`, order }));
      for (let index = 0; index <= siblings.length; index++) {
        const { orders, moved } = placeDesignElements(siblings, index, 2);
        const all = moved.map(({ order }) => order).toSpliced(index, 0, ...orders);
        if (moved.length === 0) continue;
        expect(moved.map(({ id }) => id)).toEqual(siblings.map(({ id }) => id));
        expect(all.every(isDesignOrderKey)).toBe(true);
        expect(all).toEqual([...new Set(all)].toSorted());
      }
    }
  });

  it("puts one between two elements that were given the same key", () => {
    const tied = ["a", "b", "c", "d"].map((id) => ({ id, order: "a0" }));
    const { next, moved } = insert(tied, 2, "new");
    expect(moved.map((sibling) => sibling.id)).toEqual(["c", "d"]);
    expect(new Set(next.map((sibling) => sibling.order)).size).toBe(4);
    insert([...tied, { id: "e", order: "a1" }], 1, "new");
  });
});
