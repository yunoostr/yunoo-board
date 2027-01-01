// @effect-diagnostics nodeBuiltinImport:off -- Reads and loads the installed SDK the way Node does.
/**
 * New SDK version: bump it, run this file and move each insertion it names to its new place in
 * `dist/cjs`. Check the minified names our code uses there, run this package's tests, then copy
 * the received hashes here and into `sdkAdaptation.ts`.
 */
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { ProviderInstanceId, ProviderSessionId, ThreadId } from "@yunoo/contracts";
import { knownProviderFailureMessage } from "@yunoo/provider-core/server/failure";
import * as IdAllocator from "@yunoo/provider-core/server/IdAllocator";
import * as McpProviderSessions from "@yunoo/provider-core/server/McpProviderSessions";
import * as ProviderAdapter from "@yunoo/provider-core/server/ProviderAdapter";
import * as TestProviderHost from "@yunoo/provider-testing/TestProviderHost";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { makeCursorAdapterV2 } from "./adapter.ts";
import * as CursorAgentSdk from "./CursorAgentSdk.ts";
import { deserializeWorkerError, serializeWorkerError } from "./CursorAgentSdkWorkerProtocol.ts";
import * as CursorSdk from "./CursorSdk.ts";
import { loadCursorSdk, loadCursorSqlite } from "./sdk.ts";
import {
  adaptCursorSdkFile,
  adaptCursorSdkOnLoad,
  CURSOR_SDK_ADAPTATIONS,
  insertIntoCursorSdk,
} from "./sdkAdaptation.ts";

const require = NodeModule.createRequire(import.meta.url);
const installedEntry = require.resolve("@cursor/sdk");
const installed = (file: string) =>
  NodeFS.readFileSync(NodePath.join(NodePath.dirname(installedEntry), file), "utf8");
const sha256 = (text: string) => NodeCrypto.createHash("sha256").update(text).digest("hex");

/** A copy of the package with one file changed, as another release would ship it. */
const otherRelease = (changed: string) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const root = NodeFS.realpathSync(
        NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "cursor-sdk-other-")),
      );
      const directory = NodePath.join(root, "dist/cjs");
      NodeFS.mkdirSync(directory, { recursive: true });
      NodeFS.writeFileSync(NodePath.join(root, "package.json"), '{"version":"9.9.9"}');
      for (const file of Object.keys(CURSOR_SDK_ADAPTATIONS)) {
        NodeFS.writeFileSync(
          NodePath.join(directory, file),
          file === changed ? `${installed(file)}\n` : installed(file),
        );
      }
      return { root, directory, entry: NodePath.join(directory, "index.js") };
    }),
    ({ root }) => Effect.sync(() => NodeFS.rmSync(root, { recursive: true, force: true })),
  );

describe("sdkAdaptation", () => {
  it.each([
    {
      file: "index.js",
      published: "37154476cf85a93b551652be873dd309a490ff098b419165f09fbef71708407f",
      adapted: "3ae47f093ac78b03324f26721c1335a94e5e1b65d8b83b1b706b0b4ac76ea3bb",
    },
    {
      file: "977.js",
      published: "eb0be7c5923a00911e69aa276cf74c36572c97716d231cab6f5102bb933178d3",
      adapted: "e8f285db2b3a30d5535294e4e39fe1d35248a0513f6fa55c44ded588120a369d",
    },
  ])("adapts $file to the exact content we expect", ({ file, published, adapted }) => {
    const source = installed(file);
    const { insertions } = CURSOR_SDK_ADAPTATIONS[file]!;
    const result = insertIntoCursorSdk(source, insertions);
    assert.deepEqual(
      { published: sha256(source), adapted: sha256(result) },
      { published, adapted },
    );
    assert.strictEqual(adaptCursorSdkFile(file, source), result);
    assert.strictEqual(adaptCursorSdkFile(file, result), result, "a second pass changes nothing");
    for (const { before, after } of insertions) {
      assert.isAtMost(before.length, 40);
      assert.isAtMost(after.length, 40);
    }
  });

  it("adapts both files as Node loads them and leaves them alone on disk", () => {
    const load = NodeModule.createRequire(installedEntry);
    assert.include(String(loadCursorSdk().Agent), "class");
    const chunk = load("./977.js") as { readonly modules: Readonly<Record<string, () => void>> };
    const loaded = Object.values(chunk.modules).map(String).join("\n");
    for (const code of [
      "__yunooParentRules",
      "__yunoophase",
      "__yunoob",
      "sparsePluginClones:!0",
    ]) {
      assert.include(loaded, code);
    }
    assert.notInclude(installed("index.js"), "__yunoo");
    assert.notInclude(installed("977.js"), "__yunoo");
  });

  it.effect("refuses a large chunk it does not know once the SDK loads it", () =>
    Effect.gen(function* () {
      const other = yield* otherRelease("977.js");
      adaptCursorSdkOnLoad(other.entry);
      assert.throws(
        () => NodeModule.createRequire(other.entry)("./977.js"),
        /@cursor\/sdk 9\.9\.9, 977\.js/,
      );
    }),
  );

  it("refuses a build of the SDK it does not adapt", () => {
    const esm = NodePath.join(NodePath.dirname(installedEntry), "../esm/index.js");
    assert.throws(() => adaptCursorSdkOnLoad(esm), /does not recognize its package/);
  });

  it.effect.each(["in process", "through the worker"] as const)(
    "explains an unknown package in the thread and keeps the process working: %s",
    (path) =>
      Effect.gen(function* () {
        const other = yield* otherRelease("index.js");
        const loadOther = () => {
          adaptCursorSdkOnLoad(other.entry);
          return require(other.entry) as ReturnType<typeof loadCursorSdk>;
        };
        const openWith = Effect.fn("openWith")(function* (load: typeof loadCursorSdk) {
          const runner = yield* CursorAgentSdk.makeCursorAgentSdkRunner(() => undefined).pipe(
            Effect.provideService(CursorSdk.CursorSdk, { load, loadSqlite: loadCursorSqlite }),
          );
          const instanceId = ProviderInstanceId.make("cursor");
          const threadId = ThreadId.make("cursor-other-release");
          const modelSelection = { instanceId, model: "composer-2.5" };
          const runtimePolicy = ProviderAdapter.ProviderAdapterV2RuntimePolicy.make({
            runtimeMode: "full-access",
            interactionMode: "default",
            cwd: other.root,
          });
          const adapter = yield* makeCursorAdapterV2({
            instanceId,
            environment: { HOME: other.root },
          }).pipe(
            Effect.provideService(CursorAgentSdk.CursorAgentSdkRunner, {
              ...runner,
              open: (input) =>
                runner.open(input).pipe(
                  Effect.mapError((error) =>
                    path === "in process"
                      ? error
                      : new CursorAgentSdk.CursorAgentSdkRunnerError({
                          method: error.method,
                          cause: deserializeWorkerError(serializeWorkerError(error.cause)),
                        }),
                  ),
                ),
            }),
            Effect.provide(TestProviderHost.layer({ cwd: other.root })),
          );
          const runtime = yield* adapter.openSession({
            threadId,
            providerSessionId: ProviderSessionId.make("cursor-other-release"),
            modelSelection,
            runtimePolicy,
          });
          return yield* runtime.ensureThread({ threadId, modelSelection, runtimePolicy });
        });

        const failure = yield* openWith(loadOther).pipe(Effect.flip);
        assert.strictEqual(
          knownProviderFailureMessage(failure),
          "Grok Build cannot run: Yunoo does not recognize its package (@cursor/sdk 9.9.9, index.js). Reinstall or update Yunoo. Other agents still work.",
        );

        // The refusal is a failure of that one call: everything else still loads and runs.
        NodeFS.writeFileSync(NodePath.join(other.root, "other.cjs"), "module.exports = 42;");
        assert.strictEqual(require(NodePath.join(other.root, "other.cjs")), 42);
        assert.isFunction(loadCursorSdk().Agent.create);
      }).pipe(
        Effect.scoped,
        Effect.provide(
          Layer.mergeAll(NodeServices.layer, IdAllocator.layer, McpProviderSessions.layer),
        ),
      ),
  );
});
