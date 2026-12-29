import {
  BotId,
  ProviderDriverKind,
  type ProviderInstanceConfig,
  ProviderInstanceId,
} from "@yunoo/contracts";
import { assert, describe, it } from "vite-plus/test";

import { blockedBots, isSignInVariable } from "./botReadiness.ts";

const variable = (name: string, value: string) => ({ name, value, sensitive: false });
const instance = (driver: string, environment: ProviderInstanceConfig["environment"] = []) => ({
  driver: ProviderDriverKind.make(driver),
  environment,
});
const providerInstances = {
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

describe("blockedBots", () => {
  it("names the bots protection stops, and why", () => {
    const blocked = blockedBots(
      [
        bot("on-claude", "claudeAgent"),
        bot("on-proxy", "work"),
        bot("on-codex", "plain"),
        bot("on-omp", "other"),
        bot("on-default", null),
      ],
      { providerInstances, defaultModelSelection: null },
    );
    assert.deepStrictEqual(
      blocked.map(({ name, blocked }) => [name, blocked]),
      [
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
    const blocked = blockedBots([bot("on-default", null), bot("on-claude", "claudeAgent")], {
      providerInstances,
      defaultModelSelection,
    });
    assert.deepStrictEqual(
      blocked.map(({ name }) => name),
      ["on-default"],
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
