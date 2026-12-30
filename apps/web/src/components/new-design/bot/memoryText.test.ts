import { expect, it } from "vite-plus/test";

import { withoutNoteLinks, withoutTitle } from "./memoryText";

it("drops a first heading that repeats the title, and no other", () => {
  expect(withoutTitle("# Ten seats\n\nNever more.", "Ten seats")).toBe("\nNever more.");
  expect(withoutTitle("# Other\n\nNever more.", "Ten seats")).toBe("# Other\n\nNever more.");
  expect(withoutTitle("Never more.\n# Ten seats", "Ten seats")).toBe("Never more.\n# Ten seats");
});

it("keeps the words of the links to notes, and the other links", () => {
  expect(
    withoutNoteLinks("- [Seats](memory/a.md): ten\n- [Clay](./memory/b.md)\n- [Shop](https://a.b)"),
  ).toBe("- Seats: ten\n- Clay\n- [Shop](https://a.b)");
});
