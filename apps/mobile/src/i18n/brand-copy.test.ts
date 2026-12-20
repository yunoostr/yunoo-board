import { describe, expect, it } from "@effect/vitest";

import messages from "./translations/en.json";

// Commands, file names and identifiers are written in code, so they keep the lowercase name.
const ALLOWED_LOWERCASE_YUNOO = [/yunoo\.json/g, /`yunoo [^`]*`/g];
const FORBIDDEN = [
  { name: "T3", pattern: /\bT3\b/i },
  { name: "lowercase yunoo", pattern: /\byunoo\b/ },
];

// A fixed-width element whose whole content is a yunoo command, such as `<Text>yunoo pair</Text>`.
const COMMAND_ELEMENT = /^yunoo (pair|serve|doctor|auth|project|trace)( [a-z-]+)*( --[\w-]+)*$/;

function commandElementRest(value: object): string | undefined {
  return "t" in value &&
    "c" in value &&
    typeof value.c === "string" &&
    COMMAND_ELEMENT.test(value.c)
    ? value.c.slice("yunoo".length)
    : undefined;
}

function strings(value: object | string | number | undefined): ReadonlyArray<string> {
  if (typeof value === "string") return [value];
  if (typeof value !== "object") return [];
  const rest = commandElementRest(value);
  if (rest !== undefined) return [rest];
  return Object.values(value).flatMap(strings);
}

export function brandCopyViolations(source: ReadonlyArray<string>): ReadonlyArray<string> {
  return source.flatMap((text) => {
    const visible = ALLOWED_LOWERCASE_YUNOO.reduce(
      (rest, allowed) => rest.replace(allowed, ""),
      text,
    );
    return FORBIDDEN.filter(({ pattern }) => pattern.test(visible)).map(
      ({ name }) => `${name}: ${text}`,
    );
  });
}

describe("brand copy", () => {
  it("tolerates a yunoo command that is the whole content of an element", () => {
    expect(strings({ a: ["Run ", { t: "Text", i: 1, c: "yunoo pair" }] })).toEqual([
      "Run ",
      " pair",
    ]);
  });

  it("still reads T3 in a command element", () => {
    expect(
      brandCopyViolations(strings({ a: [{ t: "Text", i: 1, c: "yunoo pair --T3" }] })),
    ).toEqual(["T3:  pair --T3"]);
  });

  it("only tolerates a real yunoo subcommand", () => {
    expect(brandCopyViolations(strings({ a: [{ t: "Text", i: 1, c: "yunoo is great" }] }))).toEqual(
      ["lowercase yunoo: yunoo is great"],
    );
  });

  it("still reads a lowercase yunoo inside an element with other text", () => {
    expect(brandCopyViolations(strings({ a: [{ t: "Text", i: 1, c: "open yunoo now" }] }))).toEqual(
      ["lowercase yunoo: open yunoo now"],
    );
  });

  it("keeps T3 and a lowercase yunoo out of the interface messages", () => {
    expect(brandCopyViolations(strings(messages))).toEqual([]);
  });

  it("flags a message that mentions T3", () => {
    expect(brandCopyViolations(["Open in T3 Code", "Open in Yunoo"])).toEqual([
      "T3: Open in T3 Code",
    ]);
  });

  it("flags a lowercase yunoo in a message", () => {
    expect(brandCopyViolations(["Open yunoo on this device"])).toEqual([
      "lowercase yunoo: Open yunoo on this device",
    ]);
  });

  it("tolerates a yunoo command in backticks", () => {
    expect(brandCopyViolations(["Run `yunoo pair` on the machine"])).toEqual([]);
  });
});
