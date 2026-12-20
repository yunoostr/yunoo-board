import { assert, it } from "@effect/vitest";
import {
  type Bot,
  BotId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@yunoo/contracts";
import * as Effect from "effect/Effect";

import { botLaunch, capText } from "./botTask.ts";

const provider = (
  instanceId: string,
  driver: string,
  effortId: string,
  role?: "reasoning",
): ServerProvider => {
  const models: ServerProvider["models"] = [
    {
      slug: "model",
      name: "Model",
      isCustom: false,
      capabilities: {
        optionDescriptors: [
          {
            id: effortId,
            label: "Effort",
            type: "select",
            ...(role === undefined ? {} : { role }),
            options: [
              { id: "low", label: "Low" },
              { id: "high", label: "High" },
            ],
          },
        ],
      },
    },
  ];
  return {
    instanceId: ProviderInstanceId.make(instanceId),
    driver: ProviderDriverKind.make(driver),
    status: "ready",
    enabled: true,
    installed: true,
    auth: { status: "authenticated" },
    checkedAt: "2026-12-10T00:00:00.000Z",
    version: "1.0.0",
    slashCommands: [],
    skills: [],
    models,
  };
};

const providers = [
  provider("claude", "claudeAgent", "effort"),
  provider("codex", "codex", "reasoningEffort"),
  provider("cursor", "cursor", "reasoning"),
  // omp marks its own `Thinking` option, as it does for every model.
  provider("omp", "omp", "thinking", "reasoning"),
];

const bot = (instanceId: string, effort: string | null): Bot => ({
  id: BotId.make("arthur"),
  name: "Arthur",
  role: "",
  picture: { kind: "yunoo", color: "#38a8f5", accessory: "glasses" },
  projects: [],
  model: { instanceId: ProviderInstanceId.make(instanceId), model: "model" },
  effort,
  permissions: "auto-accept-edits",
  skills: [],
  mergesAlone: false,
  createdAt: "2026-12-10T00:00:00.000Z",
  updatedAt: "2026-12-10T00:00:00.000Z",
});

const input = {
  modelSelection: { instanceId: ProviderInstanceId.make("claude"), model: "model" },
  runtimeMode: "full-access" as const,
  workspaceStrategy: { type: "root" as const },
};

it.effect("runs a bot on its model, effort id, permissions and a new worktree", () =>
  Effect.gen(function* () {
    const launch = yield* botLaunch(bot("codex", "high"), input, providers);
    assert.deepStrictEqual(launch, {
      modelSelection: {
        instanceId: ProviderInstanceId.make("codex"),
        model: "model",
        options: [{ id: "reasoningEffort", value: "high" }],
      },
      runtimeMode: "auto-accept-edits",
      workspaceStrategy: { type: "worktree", baseRef: "HEAD" },
    });
  }),
);

it.effect("keeps a supervised bot supervised whatever mode the client asks for", () =>
  Effect.gen(function* () {
    const launch = yield* botLaunch(
      { ...bot("codex", null), permissions: "approval-required" },
      input,
      providers,
    );
    assert.equal(launch.runtimeMode, "approval-required");
  }),
);

it.effect("runs a bot on an OhMyPi model with its Thinking level, under the task's ceiling", () =>
  Effect.gen(function* () {
    const launch = yield* botLaunch(
      { ...bot("omp", "high"), permissions: "full-access" },
      { ...input, ceiling: "approval-required" },
      providers,
    );
    assert.deepStrictEqual(launch.modelSelection, {
      instanceId: ProviderInstanceId.make("omp"),
      model: "model",
      options: [{ id: "thinking", value: "high" }],
    });
    // omp only offers Supervised and Full access: Supervised is what `--approval-mode` gets.
    assert.equal(launch.runtimeMode, "approval-required");
    const error = yield* botLaunch(bot("omp", "max"), input, providers).pipe(Effect.flip);
    assert.equal(error.message, 'model has no "max" effort. Pick another effort for Arthur.');
  }),
);

it.effect("refuses a bot on another provider, or with an effort its model lacks", () =>
  Effect.gen(function* () {
    const message = (candidate: Bot) =>
      botLaunch(candidate, input, providers).pipe(
        Effect.flip,
        Effect.map((error) => error.message),
      );
    assert.equal(
      yield* message(bot("cursor", null)),
      "Bots run on Claude, Codex or OhMyPi for now.",
    );
    assert.equal(
      yield* message(bot("claude", "max")),
      'model has no "max" effort. Pick another effort for Arthur.',
    );
    assert.equal(
      yield* message(bot("missing", null)),
      "Arthur's provider (missing) isn't set up on this server.",
    );
  }),
);

it("keeps the first lines that fit and points to the file", () => {
  assert.equal(capText("short", 100, "read /f"), "short");
  assert.equal(
    capText("one\ntwo\nthree", 9, "read /bots/a/MEMORY.md"),
    "one\ntwo\n[truncated, read /bots/a/MEMORY.md]",
  );
});
