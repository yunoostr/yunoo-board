import { expect, it } from "vite-plus/test";

import { visibleSource } from "./workflowFiles.logic";

it("shows characters that would hide code or change the order it reads in", () => {
  expect(visibleSource("a\u202Eb\u200Bc\u0000d")).toBe("a⟨U+202E⟩b⟨U+200B⟩c⟨U+0000⟩d");
  // A lone carriage return overwrites the line in some viewers; a Windows line ending does not.
  expect(visibleSource("x\ry")).toBe("x⟨U+000D⟩y");
  const plain = "const é = '日本 👩💻';\r\n\treturn é;\n";
  expect(visibleSource(plain)).toBe(plain.replace("\r\n", "\n"));
});

it.each([
  ["a joiner", 0x200c, 0x200d],
  ["the Arabic letter mark", 0x061c, 0x061c],
  ["a Hangul filler", 0x3164, 0x3164],
  ["the other fillers", 0x115f, 0x1160],
  ["a halfwidth filler", 0xffa0, 0xffa0],
  ["a variation selector", 0xfe00, 0xfe0f],
  ["a supplementary variation selector", 0xe0100, 0xe01ef],
  ["a tag", 0xe0020, 0xe007f],
  ["a direction mark", 0x200e, 0x200f],
  ["a direction change", 0x202a, 0x202e],
  ["an isolate", 0x2066, 0x2069],
])("shows %s", (_name, first, last) => {
  for (let code = first; code <= last; code++) {
    const written = `⟨U+${code.toString(16).toUpperCase().padStart(4, "0")}⟩`;
    expect(visibleSource(`a${String.fromCodePoint(code)}b`)).toBe(`a${written}b`);
  }
});
