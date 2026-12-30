import { expect, it } from "vite-plus/test";

import { withoutTitle } from "./memoryText";

it("drops a first heading that repeats the title, and no other", () => {
  expect(withoutTitle("# Ten seats\n\nNever more.", "Ten seats")).toBe("Never more.");
  expect(withoutTitle("# Other\n\nNever more.", "Ten seats")).toBe("# Other\n\nNever more.");
  expect(withoutTitle("Never more.\n# Ten seats", "Ten seats")).toBe("Never more.\n# Ten seats");
});
