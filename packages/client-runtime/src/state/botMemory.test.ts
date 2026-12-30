import { expect, it } from "vite-plus/test";

import { withoutNoteLinks } from "./botMemory.ts";

it("keeps the words of the links to notes, and the other links", () => {
  expect(
    withoutNoteLinks("- [Seats](memory/a.md): ten\n- [Clay](./memory/b.md)\n- [Shop](https://a.b)"),
  ).toBe("- Seats: ten\n- Clay\n- [Shop](https://a.b)");
});
