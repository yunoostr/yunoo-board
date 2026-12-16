// @effect-diagnostics nodeBuiltinImport:off -- Seed a local recording for the dev Replay agent.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import { ProviderDriverKind, ProviderInstanceId } from "@yunoo/contracts";
import { expect } from "e2e";
import * as Effect from "effect/Effect";

import { YUNOO_HOME } from "../e2e.config.ts";
import { makeState, rpcClient, runPromise, test, WEB } from "./yunoo.ts";

// The request omp 19.7.0 sends for its ask tool, as recorded in the omp_ask replay fixture.
const recording = [
  { type: "expect_outbound", frame: { kind: "request", method: "session/prompt" } },
  {
    type: "emit_inbound",
    frame: {
      kind: "request",
      method: "elicitation/create",
      params: {
        sessionId: "demo-session",
        mode: "form",
        message: "Fill in the form",
        requestedSchema: {
          type: "object",
          properties: {
            q1: {
              type: "string",
              title: "Which color do you prefer?",
              oneOf: [
                { const: "red", title: "Red" },
                { const: "blue", title: "Blue" },
              ],
            },
            q1__other: {
              type: "string",
              title: "Which color do you prefer? \u2014 Other",
              description: "Your own answer instead",
            },
          },
        },
      },
    },
  },
  {
    type: "emit_inbound",
    frame: { kind: "response", method: "session/prompt", result: { stopReason: "end_turn" } },
  },
]
  .map((entry) => JSON.stringify(entry))
  .join("\n");

test("omp's ask question shows in plain text", WEB, async ({ yunoo, app, browser, screen }) => {
  const replayAgent = await NodeFSP.readFile(
    new URL("../../apps/server/scripts/dev-replay-agent.ts", import.meta.url),
    "utf8",
  );
  const project = await yunoo.project("Ask demo", {
    "replay/dev-replay-agent.ts": replayAgent,
    "replay/dev-replay/showcase_transcript.ndjson": recording,
  });
  // The registry adapter reads omp's form only when the command is named omp.
  const omp = NodePath.join(project, "replay/omp");
  await NodeFSP.symlink(process.execPath, omp);
  const instanceId = ProviderInstanceId.make("scenario-omp-agent");
  await runPromise(
    Effect.gen(function* () {
      const client = yield* rpcClient(YUNOO_HOME, app.baseUrl ?? "");
      yield* client["server.updateSettings"]({
        patch: {},
        providerInstanceMutation: {
          operation: "upsert",
          instanceId,
          instance: {
            driver: ProviderDriverKind.make("acpRegistry"),
            displayName: "OMP fixture",
            enabled: true,
            config: {
              source: "local",
              commandPath: omp,
              commandArgs: [NodePath.join(project, "replay/dev-replay-agent.ts")],
            },
          },
        },
      });
    }).pipe(Effect.scoped),
  );
  const { cli } = makeState(YUNOO_HOME);
  const started = await runPromise(
    cli(
      [
        "thread",
        "start",
        project,
        "Ask me which color I prefer.",
        "--title",
        "Pick a color",
        "--provider",
        instanceId,
        "--model",
        "default",
        "--wait",
        "--json",
      ],
      [2],
    ),
  );
  const { threadId } = JSON.parse(started.stdout) as { threadId: string };
  await yunoo.open({ threadId });
  // A client that has not seen the welcome screen starts on it, over the thread.
  await screen.getByRole("dialog", { name: "Welcome to yunoo" }).waitFor();
  await browser.keyboard.press("Escape");

  await expect(screen.getByText("Which color do you prefer?")).toBeVisible();
  await app.screenshot("ask-question");
  await expect(screen.getByText("Fill in the form")).toBeHidden();
});
