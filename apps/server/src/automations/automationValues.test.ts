import type { AutomationValue } from "@yunoo/contracts";
import type * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { payloadOf } from "./automationValues.ts";

const info = (key: string) => ({ ref: { step: "read", path: [key] } });
/** What a workflow is given: `value` written with `<>` where the info is. */
const given = (value: string, shown?: Schema.Json) => {
  const parts: AutomationValue = value
    .split("<>")
    .flatMap((text, index) => [
      ...(index === 0 ? [] : [info("shown")]),
      ...(text === "" ? [] : [{ text }]),
    ]);
  return payloadOf(parts, new Map([["read", shown === undefined ? {} : { shown }]]));
};

describe("what a step gives a workflow", () => {
  it.each([
    { name: "a quote", title: 'The "big" one' },
    { name: "a backslash", title: "C:\\new folder\\u0041" },
    { name: "a line break", title: "One\r\n\ttwo\u2028three" },
    { name: "punctuation", title: 'a", "b": "c' },
    { name: "digits alone", title: "2024" },
    { name: "the text of an object", title: '{"a":1}' },
    { name: "the text of nothing", title: "null" },
    { name: "half a character", title: "\ud83d" },
  ])("keeps $name as text, wherever it stands", ({ title }) => {
    expect(given("<>", title)).toBe(title);
    expect(given('{"name":"<>"}', title)).toStrictEqual({ name: title });
    expect(given('{"name":"[<>] \\"new\\"","n":1}', title)).toStrictEqual({
      name: `[${title}] "new"`,
      n: 1,
    });
    expect(given('{"name": <>, "n": 1}', title)).toStrictEqual({ name: title, n: 1 });
    expect(given('["<>", <>]', title)).toStrictEqual([title, title]);
  });

  it.each([{ shown: 5 }, { shown: true }, { shown: { a: ["b"] } }, { shown: ["x", "y"] }])(
    "keeps $shown as it is in place of a value, and as text among text",
    ({ shown }) => {
      expect(given("<>", shown)).toStrictEqual(shown);
      expect(given(" <>\n", shown)).toStrictEqual(shown);
      expect(given('{"of":{"it":<>}}', shown)).toStrictEqual({ of: { it: shown } });
    },
  );

  it("writes in a text what is not one", () => {
    expect(given('"n: <>"', 5)).toBe("n: 5");
    expect(given('"l: <>"', ["x", "y"])).toBe("l: x, y");
    expect(given('"o: <>"', { a: "b" })).toBe('o: {"a":"b"}');
  });

  it.each([{ shown: [] }, { shown: [""] }, { shown: "" }, { shown: " " }, { shown: {} }])(
    "gives $shown as it is when it stands alone, empty or not",
    ({ shown }) => {
      expect(given("<>", shown)).toStrictEqual(shown);
      expect(given(" <>\n", shown)).toStrictEqual(shown);
    },
  );

  it("gives an empty object for a field left empty, or for an info alone with no value", () => {
    expect(payloadOf(undefined, new Map())).toStrictEqual({});
    expect(payloadOf([], new Map())).toStrictEqual({});
    expect(given(" \n")).toStrictEqual({});
    expect(given("<>")).toStrictEqual({});
    expect(given(" <>\n")).toStrictEqual({});
    expect(given("<>", null)).toStrictEqual({});
    // With anything else beside it, it is not alone.
    expect(given("<><>", "")).toBe("");
    expect(given('{"a":<>,"b":"<>"}')).toStrictEqual({ a: null, b: "" });
  });

  it("gives as text what is not JSON before the infos are in it", () => {
    expect(given("Look at <>", "2024")).toBe("Look at 2024");
    // Half a number, half an escape, or the inside of an object: none of them is a value.
    expect(given("1<>", 5)).toBe("15");
    expect(given('{"a":"\\<>"}', "n")).toBe('{"a":"\\n"}');
    expect(given('{"a":"\\u00<>"}', "41")).toBe('{"a":"\\u0041"}');
    expect(given("{<>}", '"a":1')).toBe('{"a":1}');
    // An info never names a field.
    expect(given('{"a":1,"<>":2}', "a")).toBe('{"a":1,"a":2}');
    expect(given('{"x <>" : 2}', "a")).toBe('{"x a" : 2}');
  });

  it("reads JSON with no info as it always did", () => {
    expect(given('{"n": 3}')).toStrictEqual({ n: 3 });
    expect(given("3")).toBe(3);
    expect(given("Monday")).toBe("Monday");
  });
});
