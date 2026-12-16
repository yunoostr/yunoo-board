// @effect-diagnostics nodeBuiltinImport:off - decides at module load whether the suite runs, before any Effect runtime.
import * as NodeChildProcess from "node:child_process";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { ProviderInstanceId, ProviderSessionId, ThreadId } from "@yunoo/contracts";
import * as IdAllocator from "@yunoo/provider-core/server/IdAllocator";
import * as McpProviderSessions from "@yunoo/provider-core/server/McpProviderSessions";
import { ProviderAdapterV2RuntimePolicy } from "@yunoo/provider-core/server/ProviderAdapter";
import { OmpSettings } from "@yunoo/provider-omp/settings";
import { makeOmpAdapterV2 } from "@yunoo/provider-omp/testing";
import * as TestProviderHost from "@yunoo/provider-testing/TestProviderHost";
import { resolveSelfInvocation } from "@yunoo/shared/nodeRuntime";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { makeTurnInput } from "../Adapters/AcpAdapterV2.testkit.ts";
import { OMP_MODEL_SELECTION } from "./fixtures/shared.ts";

// The replay fixtures prove omp's wire in CI. This runs the real omp, so it needs one signed in
// with `omp login`, and it reads and writes the real ~/.omp (sessions, settings). It is opt-in: `YUNOO_OMP_LIVE=1 vp test run apps/server/src/orchestration-v2/testkit/OmpLive.live.test.ts`.
const OMP_BIN = process.env.YUNOO_OMP_BIN ?? "omp";
const live =
  process.env.YUNOO_OMP_LIVE === "1" &&
  NodeChildProcess.spawnSync(OMP_BIN, ["--version"], { stdio: "ignore" }).status === 0;

// vitest sets NODE_ENV=test, TEST and VITEST, under which omp ignores its stored login; it gets
// the environment of a terminal instead.
const VITEST_ENV_KEYS = new Set(["NODE_ENV", "TEST", "DEV", "PROD", "MODE", "SSR", "BASE_URL"]);
const ompEnvironment = Object.fromEntries(
  Object.entries(process.env).filter(
    ([key]) => !VITEST_ENV_KEYS.has(key) && !key.startsWith("VITEST") && !key.startsWith("VP_"),
  ),
);

const OMP_LIVE_SETTINGS = Schema.decodeSync(OmpSettings)({ enabled: true, binaryPath: OMP_BIN });

const testLayer = Layer.mergeAll(
  NodeServices.layer,
  NodeCrypto.layer,
  IdAllocator.layer,
  McpProviderSessions.layer,
  TestProviderHost.layer().pipe(
    Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  ),
);

describe.skipIf(!live)("OhMyPi live", () => {
  it.live(
    "answers a simple turn in Full access without asking",
    () =>
      Effect.gen(function* () {
        const fileSystem = yield* FileSystem.FileSystem;
        const cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix: "yunoo-omp-live-" });
        const instanceId = ProviderInstanceId.make("omp");
        const threadId = ThreadId.make("thread-omp-live");
        const adapter = yield* makeOmpAdapterV2({
          instanceId,
          settings: OMP_LIVE_SETTINGS,
          environment: ompEnvironment,
          selfInvocation: yield* resolveSelfInvocation(),
        });
        const runtimePolicy = ProviderAdapterV2RuntimePolicy.make({
          runtimeMode: "full-access",
          interactionMode: "default",
          cwd,
        });
        // The model the fixtures are recorded on, so the account that recorded them can run this.
        const modelSelection = { instanceId, model: OMP_MODEL_SELECTION.model } as const;
        const session = yield* adapter.openSession({
          threadId,
          providerSessionId: ProviderSessionId.make("provider-session-omp-live"),
          modelSelection,
          runtimePolicy,
        });
        const providerThread = yield* session.ensureThread({
          threadId,
          modelSelection,
          runtimePolicy,
        });
        yield* session.startTurn(
          makeTurnInput({
            threadId,
            providerThread,
            instanceId,
            runtimePolicy: { ...runtimePolicy },
            modelSelection,
            now: yield* DateTime.now,
            messageText: "Respond with exactly: omp live ok",
          }),
        );
        const events = yield* session.events.pipe(
          Stream.takeUntil((event) => event.type === "turn.terminal"),
          Stream.runCollect,
        );
        const terminal = events.find((event) => event.type === "turn.terminal");
        assert.equal(terminal?.type === "turn.terminal" ? terminal.status : undefined, "completed");
        assert.isTrue(
          events.some(
            (event) =>
              event.type === "message.updated" &&
              event.message.role === "assistant" &&
              event.message.text.includes("omp live ok"),
          ),
          "omp's reply must carry the requested text",
        );
        assert.isFalse(
          events.some((event) => event.type === "runtime_request.updated"),
          "Full access must not wait for an approval",
        );
      }).pipe(Effect.provide(testLayer), Effect.scoped),
    180_000,
  );
});
