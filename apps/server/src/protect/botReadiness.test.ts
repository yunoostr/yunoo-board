import {
  BotId,
  ProviderDriverKind,
  type ProviderInstanceConfig,
  ProviderInstanceId,
} from "@yunoo/contracts";
import { assert, describe, it } from "vite-plus/test";

import { botReadiness, isSignInVariable } from "./botReadiness.ts";

const variable = (name: string, value: string) => ({ name, value, sensitive: false });
const instance = (driver: string, environment: ProviderInstanceConfig["environment"] = []) => ({
  driver: ProviderDriverKind.make(driver),
  environment,
});
const providerInstances = {
  // As the server saves a value kept as a secret.
  [ProviderInstanceId.make("secret")]: instance("claudeAgent", [
    { name: "ANTHROPIC_API_KEY", value: "", sensitive: true, valueRedacted: true },
  ]),
  [ProviderInstanceId.make("set")]: {
    ...instance("claudeAgent"),
    config: {
      launchArgs: "--settings FAKE-CONTENT",
      homePath: "/home/owner/FAKE-CONTENT",
      autoCompactWindow: "300000",
      customModels: ["some-model"],
      idleCompaction: "off",
    },
  },
  [ProviderInstanceId.make("compacts")]: {
    ...instance("claudeAgent"),
    config: { idleCompaction: "off" },
  },
  [ProviderInstanceId.make("work")]: instance("claudeAgent", [
    variable("ANTHROPIC_BASE_URL", "https://proxy.example.invalid"),
  ]),
  [ProviderInstanceId.make("plain")]: instance("codex", [
    variable("RUST_LOG", "info"),
    // An entry left empty sets nothing.
    variable("OPENAI_API_KEY", ""),
  ]),
  [ProviderInstanceId.make("other")]: instance("omp"),
};
const bot = (name: string, instanceId: string | null) => ({
  id: BotId.make(name),
  name,
  model:
    instanceId === null
      ? null
      : { instanceId: ProviderInstanceId.make(instanceId), model: "some-model" },
});

describe("botReadiness", () => {
  it("names the bots protection stops, and why", () => {
    const readiness = botReadiness(
      [
        bot("on-claude", "claudeAgent"),
        bot("on-secret", "secret"),
        bot("on-proxy", "work"),
        bot("on-codex", "plain"),
        bot("on-omp", "other"),
        bot("on-default", null),
      ],
      { providerInstances, defaultModelSelection: null },
    );
    assert.deepStrictEqual(
      readiness.flatMap(({ name, blocked }) => (blocked === undefined ? [] : [[name, blocked]])),
      [
        ["on-secret", { reason: "signIn", variable: "ANTHROPIC_API_KEY" }],
        ["on-proxy", { reason: "signIn", variable: "ANTHROPIC_BASE_URL" }],
        ["on-omp", { reason: "agent", driver: "omp" }],
      ],
    );
  });

  it("counts a bot without a model with the default one", () => {
    const defaultModelSelection = {
      instanceId: ProviderInstanceId.make("other"),
      model: "some-model",
    };
    const readiness = botReadiness([bot("on-default", null), bot("on-claude", "claudeAgent")], {
      providerInstances,
      defaultModelSelection,
    });
    assert.deepStrictEqual(
      readiness.map(({ name, blocked }) => [name, blocked?.reason]),
      [
        ["on-default", "agent"],
        ["on-claude", undefined],
      ],
    );
  });

  it("names the settings a bot that starts goes without, never what they hold", () => {
    const readiness = botReadiness(
      [
        bot("on-set", "set"),
        bot("on-codex", "plain"),
        bot("on-claude", "claudeAgent"),
        // The one setting besides the models that a protected bot keeps.
        bot("on-compacts", "compacts"),
      ],
      { providerInstances, defaultModelSelection: null },
    );
    assert.deepStrictEqual(
      readiness.map(({ name, blocked, leftOut }) => [name, blocked, leftOut]),
      [
        ["on-set", undefined, ["home folder", "launch arguments", "auto-compact"]],
        ["on-codex", undefined, ["variables"]],
        ["on-claude", undefined, []],
        ["on-compacts", undefined, []],
      ],
    );
  });

  it("tells a sign-in or an address from other settings", () => {
    for (const name of [
      "ANTHROPIC_API_KEY",
      "ANTHROPIC_AUTH_TOKEN",
      "ANTHROPIC_BASE_URL",
      "ANTHROPIC_CUSTOM_HEADERS",
      "ANTHROPIC_FOUNDRY_API_KEY",
      "CLAUDE_CODE_OAUTH_TOKEN",
      "CLAUDE_CODE_USE_BEDROCK",
      "OPENAI_API_KEY",
      "OPENAI_BASE_URL",
      "CODEX_API_KEY",
      "AZURE_OPENAI_API_KEY",
      "AWS_SECRET_ACCESS_KEY",
    ]) {
      assert.isTrue(isSignInVariable(name), name);
    }
    for (const name of ["ANTHROPIC_MODEL", "CLAUDE_CODE_TASK_LIST_ID", "RUST_LOG", "AWS_REGION"]) {
      assert.isFalse(isSignInVariable(name), name);
    }
  });
});
