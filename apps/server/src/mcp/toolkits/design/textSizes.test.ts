import { assert, it } from "@effect/vitest";
import { type DesignElement, DesignElementId, type DesignProps } from "@yunoo/contracts";

import { estimatedSize } from "./textSizes.ts";

const estimate = (
  width: number | null,
  props: DesignProps,
  ...texts: ReadonlyArray<DesignProps>
) => {
  const runs = Object.fromEntries(
    texts.map((run, index) => [`r${index}`, { order: `a${index}`, ...run }]),
  );
  const element: DesignElement = {
    id: DesignElementId.make("t"),
    parentId: null,
    order: "a0",
    type: "text",
    version: 1,
    props: { fontSize: 10, ...props, runs },
  };
  return estimatedSize(element, width);
};

it("estimates a text in the font it names, each part in its own", () => {
  const text = "a".repeat(10);
  assert.deepStrictEqual(estimate(null, {}, { text }), { width: 46, height: 12 });
  const mono = { fontFamily: "JetBrains Mono" };
  assert.deepStrictEqual(estimate(null, mono, { text }), { width: 60, height: 12 });
  // A font that does not come with Yunoo is drawn in the default one.
  assert.deepStrictEqual(estimate(null, { fontFamily: "Arial" }, { text }).width, 46);
  assert.deepStrictEqual(estimate(null, { letterSpacing: 0.1 }, { text }).width, 56);
  assert.deepStrictEqual(estimate(null, {}, { text }, { text, ...mono, fontSize: 20 }), {
    width: 166,
    height: 24,
  });
});

it("leaves room for the markers of a list, in each of its lines", () => {
  const text = "aaaaa aaaaa\n\naaaaa";
  // 12.5 for the bullet, and 50.6 for the first line.
  assert.deepStrictEqual(estimate(null, { list: "bullet" }, { text }), { width: 64, height: 36 });
  assert.deepStrictEqual(estimate(60, {}, { text }), { width: 60, height: 36 });
  assert.deepStrictEqual(estimate(60, { list: "bullet" }, { text }), { width: 60, height: 48 });
  assert.deepStrictEqual(estimate(null, { list: "number" }, { text }).width, 71);
});

it("takes a line for no text, and for a last empty line", () => {
  assert.deepStrictEqual(estimate(50, {}), { width: 50, height: 12 });
  assert.deepStrictEqual(estimate(50, {}, { text: "a\n" }).height, 24);
});
