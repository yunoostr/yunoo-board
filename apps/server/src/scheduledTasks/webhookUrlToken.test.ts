// @effect-diagnostics nodeBuiltinImport:off
import * as NodeVM from "node:vm";

import { assert, it } from "@effect/vitest";

import { withoutHookAddresses } from "./webhookUrlToken.ts";

it("withholds what follows the id of a hook, however its address is written", () => {
  for (const [written, shown] of [
    ["/api/hooks/auto-a1/secret", "/api/hooks/auto-a1/[withheld]"],
    [
      "GET /api/hooks/wf-in.push/secret/more?a=secret 404",
      "GET /api/hooks/wf-in.push/[withheld] 404",
    ],
    ["/api/hooks/scheduled-task%3At1/secret", "/api/hooks/scheduled-task%3At1/[withheld]"],
    ["//api//hooks//auto-a1//secret", "//api//hooks//auto-a1//[withheld]"],
    ["%252Fapi%252Fhooks%252Fauto-a1%252Fsecret", "%252Fapi%252Fhooks%252Fauto-a1%252F[withheld]"],
    [
      String.raw`{"url":"\/api\/hooks\/auto-a1\/secret"}`,
      String.raw`{"url":"\/api\/hooks\/auto-a1\/[withheld]"}`,
    ],
    ["/API/hooks/auto-a1/secret", "/API/hooks/auto-a1/[withheld]"],
    ["path /hooks/auto-a1/secret", "path /hooks/auto-a1/[withheld]"],
    ["/api/hooks/secret", "/api/hooks/[withheld]"],
    ["/api/hooks/auto-a1/[withheld]", "/api/hooks/auto-a1/[withheld]"],
  ] as const) {
    assert.strictEqual(withoutHookAddresses(written), shown);
  }
});

it("leaves a text with no such address as it is", () => {
  for (const text of [
    "apps/web/src/hooks/useSettings.ts:12",
    "https://api.github.com/repos/acme/site/hooks/123/tests",
    "/api/hooks/",
    "a call to auto-a1 was refused",
  ]) {
    assert.strictEqual(withoutHookAddresses(text), text);
  }
});

it("takes a time proportional to the size of the text", () => {
  const units = [
    "/",
    "%2525252f",
    "api",
    "hooks/",
    "api/hooks/",
    "hooks/auto-",
    "api/hooks/auto-a",
    "auto-a",
  ];
  for (const unit of units) {
    const text = unit.repeat(Math.ceil((1 << 20) / unit.length));
    const work = () => withoutHookAddresses(text);
    // A limit that stops the work itself, far above what it takes.
    NodeVM.runInNewContext("work()", { work }, { timeout: 4_000 });
  }
});

it("never throws on a text too long to look through, nor lets its address out", () => {
  const size = 24 * 1024 * 1024;
  for (const long of [
    `/api/hooks/auto-${"a".repeat(size)}/planted-token`,
    `/api${"/".repeat(size)}hooks/auto-1/planted-token`,
  ]) {
    // Not `notInclude`, which would print the whole text.
    assert.isFalse(withoutHookAddresses(long).includes("planted-token"));
  }
});
