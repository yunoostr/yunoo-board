import { expect, it } from "vite-plus/test";

import { visibleSource } from "./workflowFiles.logic";

it("shows characters that would hide code or change the order it reads in", () => {
  expect(visibleSource("a\u202Eb\u200Bc\u0000d")).toBe("a⟨U+202E⟩b⟨U+200B⟩c⟨U+0000⟩d");
  // A lone carriage return overwrites the line in some viewers; a Windows line ending does not.
  expect(visibleSource("x\ry")).toBe("x⟨U+000D⟩y");
  const plain = "const é = '日本 👩‍💻';\r\n\treturn é;\n";
  expect(visibleSource(plain)).toBe(plain.replace("\r\n", "\n"));
});
