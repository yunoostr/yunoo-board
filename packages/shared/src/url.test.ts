import { expect, it } from "vite-plus/test";

import { pageAddress } from "./url.ts";

it("names a page by its address, without a sign-in or a place in it", () => {
  for (const [address, expected] of [
    ["https://me:secret@example.com/a?b=1#plans", "https://example.com/a?b=1"],
    ["https://example.com/#/cart", "https://example.com/#/cart"],
    ["https://example.com/#!/cart", "https://example.com/#!/cart"],
    ["file:///etc/hosts", undefined],
    ["not an address", undefined],
    [`https://example.com/${"a".repeat(4096)}`, undefined],
    [null, undefined],
  ] as const) {
    expect(pageAddress(address)?.href).toBe(expected);
  }
});
