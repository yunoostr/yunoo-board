import { assert, describe, it } from "@effect/vitest";

import { moduleNameClashes } from "./module-name-clashes.ts";

describe("moduleNameClashes", () => {
  it("finds modules that differ only by case or extension", () => {
    assert.deepEqual(
      moduleNameClashes([
        "web/MovingTopics.tsx",
        "web/movingTopics.ts",
        "web/Inbox/row.ts",
        "web/inbox/row.ts",
        "web/menu.ts",
        "web/menu.tsx",
      ]),
      [
        ["web/MovingTopics.tsx", "web/movingTopics.ts"],
        ["web/Inbox/row.ts", "web/inbox/row.ts"],
        ["web/menu.ts", "web/menu.tsx"],
      ],
    );
  });

  it("accepts a test, a platform variant, a declaration and a file that is not a module", () => {
    assert.deepEqual(
      moduleNameClashes([
        "web/menu.ts",
        "web/menu.test.ts",
        "web/menu.ios.ts",
        "web/menu.css",
        "web/other/menu.ts",
        "web/tool.cjs",
        "web/tool.d.cts",
      ]),
      [],
    );
  });
});
