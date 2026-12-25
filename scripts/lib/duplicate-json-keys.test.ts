import { describe, expect, it } from "vite-plus/test";

import { duplicateJsonKeys } from "./duplicate-json-keys.ts";

describe("duplicateJsonKeys", () => {
  it("finds a key written twice, with the same value or not", () => {
    expect(duplicateJsonKeys('{ "a": "x", "b": "y", "a": "x" }')).toEqual(["a"]);
    expect(duplicateJsonKeys('{ "a": ["to ", ["state"]], "b": "y", "a": "z" }')).toEqual(["a"]);
    expect(duplicateJsonKeys('{ "a": 1, "\\u0061": 2 }')).toEqual(["a"]);
  });

  it("finds one inside a value", () => {
    expect(
      duplicateJsonKeys('{ "a": [["count", "plural", { "one": "x", "one": "y" }]], "b": "z" }'),
    ).toEqual(["one"]);
  });

  it("leaves alone a key that several objects have, and text that looks like one", () => {
    expect(
      duplicateJsonKeys(
        '{ "a": { "one": "x" }, "b": { "one": "y" }, "c": "\\"a\\": {", "d": ["a", "}"], "e": "a" }',
      ),
    ).toEqual([]);
  });
});
