import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
  mcpClientScopes,
  WS_METHODS,
} from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { requiredScopeForRpcMethod } from "../auth/RpcAuthorization.ts";

// Which bot is in which space decides whom it may write to. Only the owner may say it, never
// anything an agent can call. `botAccess.test.ts` of the automations covers the credentials the
// server gives a thread: no RPC takes them.

const WRITES = [
  WS_METHODS.spacesCreate,
  WS_METHODS.spacesUpdate,
  WS_METHODS.spacesReorder,
  WS_METHODS.spacesDelete,
  // A bot is made in a space, and its order holds the groups of each.
  WS_METHODS.botsCreate,
  WS_METHODS.botsSetLayout,
] as const;

it.each(WRITES)(
  "asks for settings:write on %s, which no sandboxed agent session carries",
  (method) => {
    assert.strictEqual(requiredScopeForRpcMethod(method), AuthSettingsWriteScope);
    for (const access of ["read-only", "approval-required", "auto-accept-edits", "auto"] as const) {
      assert.notInclude(mcpClientScopes(access), AuthSettingsWriteScope, access);
    }
  },
);

it("knows every method of the spaces as a read or a change", () => {
  const methods = Object.values(WS_METHODS).filter((method) => method.startsWith("spaces."));
  const writes = WRITES.filter((method) => method.startsWith("spaces."));
  assert.sameMembers(methods, [...writes, WS_METHODS.spacesSubscribe]);
  assert.strictEqual(
    requiredScopeForRpcMethod(WS_METHODS.spacesSubscribe),
    AuthOrchestrationReadScope,
  );
});

it.effect("gives agents no MCP tool that changes a space or puts a bot in one", () =>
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
      if (/\bSpaces\.ts"|\bspace_bots\b|\bINTO spaces\b|\bcreate(?:Asked)?Bot\(/.test(text))
        writes.push(file);
    }
    assert.isAbove(sources.length, 10);
    assert.deepStrictEqual(writes, []);
  }).pipe(Effect.provide(NodeServices.layer)),
);
