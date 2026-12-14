import { assert, describe, it } from "@effect/vitest";

import { parseByteRange } from "./mock-update-server.ts";

describe("mock-update-server", () => {
  it("serves the single byte ranges a differential update asks for", () => {
    assert.deepStrictEqual(parseByteRange("bytes=0-99", 1000), { start: 0, end: 99 });
    assert.deepStrictEqual(parseByteRange("bytes=900-1200", 1000), { start: 900, end: 999 });
    assert.deepStrictEqual(parseByteRange("bytes=900-", 1000), { start: 900, end: 999 });
    assert.equal(parseByteRange("bytes=1000-1001", 1000), "unsatisfiable");
    assert.isUndefined(parseByteRange(undefined, 1000));
    assert.isUndefined(parseByteRange("bytes=0-1,5-9", 1000));
  });
});
