import { assert, describe, it } from "@effect/vitest";
import * as Result from "effect/Result";

import { ttf, woff, woff2 } from "./designFont.testkit.ts";
import { readDesignFont } from "./readDesignFont.ts";

const fontIn = (bytes: Uint8Array) => Result.getOrThrow(readDesignFont(bytes));
const problemIn = (bytes: Uint8Array) =>
  Result.match(readDesignFont(bytes), { onFailure: (problem) => problem, onSuccess: () => null });

describe("readDesignFont", () => {
  it.each(Object.entries({ ttf, woff, woff2 }))(
    "reads the name and the weights of a %s, and keeps it as it is",
    (kind, write) => {
      const bytes = write({ name: "Marée Basse Bold", weight: 700 });
      assert.deepEqual(fontIn(bytes), {
        bytes,
        mimeType: `font/${kind}` as "font/ttf",
        font: { name: "Marée Basse Bold", lightest: 700, heaviest: 700 },
      });
      // One for all weights is named as their family is.
      assert.deepEqual(fontIn(write({ name: "Tide", range: [100, 850] })).font, {
        name: "Tide",
        lightest: 100,
        heaviest: 850,
      });
      // Cut at any place, it is never taken, nor does it fail in another way.
      for (let length = 12; length < bytes.length; length += 7) {
        assert.strictEqual(problemIn(bytes.subarray(0, length)), "damaged");
      }
      for (const without of ["head", "cmap", "glyf"]) {
        assert.strictEqual(problemIn(write({ without })), "damaged");
      }
    },
  );

  it("goes by what a file holds", () => {
    assert.strictEqual(problemIn(new Uint8Array()), "unknown-type");
    assert.strictEqual(problemIn(Buffer.from("<html>not a font</html>")), "unknown-type");
    assert.strictEqual(problemIn(Buffer.from("ttcf and then several fonts")), "unknown-type");
    const several = woff2();
    several.write("ttcf", 4);
    assert.strictEqual(problemIn(several), "unknown-type");
  });

  it("does not open up a small file that says it is huge", () => {
    assert.strictEqual(problemIn(woff2({}, 200_000_000)), "too-large");
    const packed = woff();
    packed.writeUInt32BE(200_000_000, 44 + 12);
    assert.strictEqual(problemIn(packed), "too-large");
  });

  it("makes do without a name, and takes nothing unseen in one", () => {
    assert.strictEqual(fontIn(ttf({ without: "name" })).font.name, "");
    assert.strictEqual(fontIn(ttf({ name: " Tide\n\u202eBold " })).font.name, "Tide Bold");
    assert.strictEqual(fontIn(ttf({ name: "T".repeat(500) })).font.name.length, 100);
    // Some old fonts count their weights from 1 to 9.
    assert.strictEqual(fontIn(ttf({ weight: 7 })).font.lightest, 700);
  });
});
