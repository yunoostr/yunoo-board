// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { OmpSettings } from "@yunoo/provider-omp/settings";
import { listOmpSessions } from "@yunoo/provider-omp/testing";
import { writeFakeCli } from "@yunoo/provider-testing/fakeCli";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

const mockAgentPath = NodePath.join(
  NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)),
  "../../scripts/acp-mock-agent.ts",
);

const ompSettings = Schema.decodeSync(OmpSettings);

describe("listOmpSessions", () => {
  it.live(
    "lists a project's sessions through `omp acp`, with omp's launch arguments and no extension",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const directory = yield* fs.makeTempDirectoryScoped({ prefix: "omp-sessions-" });
        const argsPath = NodePath.join(directory, "args.json");
        // A stand-in `omp` that records how it was launched, then speaks ACP like the mock agent.
        const binaryPath = writeFakeCli({
          directory,
          name: "omp",
          env: { YUNOO_ACP_SESSION_LIFECYCLE: "1" },
          source: `import { spawn } from "node:child_process";
import { writeFileSync } from "node:fs";
writeFileSync(${JSON.stringify(argsPath)}, JSON.stringify(process.argv.slice(2)));
spawn(process.execPath, [${JSON.stringify(mockAgentPath)}], { stdio: "inherit" }).on("exit", (code) =>
  process.exit(code ?? 0),
);`,
        });
        const cwd = NodePath.join(directory, "project");
        yield* fs.makeDirectory(cwd);

        const listed = yield* listOmpSessions({
          settings: ompSettings({
            enabled: true,
            binaryPath,
            launchArgs: '--model "openai/gpt-5.5"',
          }),
          environment: process.env,
          cwd,
        });

        assert.deepEqual(JSON.parse(NodeFS.readFileSync(argsPath, "utf8")), [
          "acp",
          "--approval-mode",
          "always-ask",
          "--model",
          "openai/gpt-5.5",
          "--no-extensions",
        ]);
        assert.deepEqual(
          listed.sessions.map((session) => [session.sessionId, session.cwd, session.title]),
          [["mock-session-1", cwd, "Mock session"]],
        );
        assert.isTrue(listed.canLoad);
        assert.isTrue(listed.canResume);
      }).pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)), Effect.scoped),
  );
});
