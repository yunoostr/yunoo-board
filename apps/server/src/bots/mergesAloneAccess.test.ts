import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { AuthSettingsWriteScope, mcpClientScopes, WS_METHODS } from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { requiredScopeForRpcMethod } from "../auth/RpcAuthorization.ts";

// A bot's right to merge alone lives in its bot.json. Only the owner may give it: through
// `bots.update`, never through anything an agent can call. The Claude adapter's test "lets a bot
// read its soul, memory and skills, and nothing else in its folder" covers the files.

it("changes a bot only with settings:write, which no sandboxed agent session carries", () => {
  for (const method of [WS_METHODS.botsUpdate, WS_METHODS.botsSetPicture]) {
    assert.strictEqual(requiredScopeForRpcMethod(method), AuthSettingsWriteScope, method);
  }
  for (const access of ["read-only", "approval-required", "auto-accept-edits", "auto"] as const) {
    assert.notInclude(mcpClientScopes(access), AuthSettingsWriteScope, access);
  }
});

it.effect("gives agents no MCP tool that writes a bot", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const mcp = path.join(import.meta.dirname, "../mcp");
    const sources = (yield* fs.readDirectory(mcp, { recursive: true })).filter(
      (file) => file.endsWith(".ts") && !file.includes(".test") && !file.includes("testkit"),
    );
    const writes: Array<string> = [];
    for (const file of sources) {
      const text = yield* fs.readFileString(path.join(mcp, file));
      if (
        /\bbots(?:\.value)?\.(?:update|create|setPicture|delete|createSkill|importSkill|setLayout)\(/.test(
          text,
        )
      ) {
        writes.push(file);
      }
    }
    assert.isAbove(sources.length, 10);
    assert.deepStrictEqual(writes, []);
  }).pipe(Effect.provide(NodeServices.layer)),
);
