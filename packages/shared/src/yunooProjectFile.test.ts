import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import committedSchema from "./yunooProjectFile.schema.json" with { type: "json" };
import { buildYunooProjectFileJsonSchema, YunooProjectFileFromJson } from "./yunooProjectFile.ts";

const decodeJson = Schema.decodeUnknownSync(YunooProjectFileFromJson);

// yunoo.json files link to the committed copy; write the new schema there when this fails.
it("keeps the committed JSON schema in sync with the project file schema", () => {
  expect(committedSchema).toEqual(buildYunooProjectFileJsonSchema());
});

describe("YunooProjectFileFromJson", () => {
  it("decodes lenient JSONC with comments and trailing commas", () => {
    const decoded = decodeJson(`{
      // team scripts
      "iconPath": "assets/logo.svg",
      "scripts": [
        { "name": "Dev", "command": "pnpm dev", "stopOnSettle": true, },
      ],
    }`);

    expect(decoded.iconPath).toBe("assets/logo.svg");
    expect(decoded.scripts?.[0]).toEqual({ name: "Dev", command: "pnpm dev", stopOnSettle: true });
  });
});
