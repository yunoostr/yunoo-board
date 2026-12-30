import { ProviderInstanceId } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { botModelText, folderName } from "./bot-settings.logic";

const claude = ProviderInstanceId.make("claude");
const providers = [
  {
    instanceId: claude,
    models: [
      {
        slug: "claude-opus-5",
        name: "Opus 5",
        isCustom: false,
        capabilities: {
          optionDescriptors: [
            {
              id: "effort",
              label: "Effort",
              type: "select" as const,
              options: [
                { id: "medium", label: "Medium" },
                { id: "high", label: "High" },
              ],
            },
          ],
        },
      },
    ],
  },
];

describe("botModelText", () => {
  const model = { instanceId: claude, model: "claude-opus-5" };

  it("says the model, then the effort when the bot has one", () => {
    expect(botModelText({ model, effort: "high" }, providers)).toBe("Claude Opus 5, High");
    expect(botModelText({ model, effort: null }, providers)).toBe("Claude Opus 5");
  });

  it("keeps the model alone while its provider is not known", () => {
    expect(botModelText({ model, effort: "high" }, [])).toBe("Claude Opus 5");
  });

  it("has nothing to say for a bot on the default model", () => {
    expect(botModelText({ model: null, effort: null }, providers)).toBeNull();
  });
});

describe("folderName", () => {
  it("keeps the last part of a path, whichever system wrote it", () => {
    expect(folderName("/home/ada/.yunoo/bots/felix/")).toBe("felix");
    expect(folderName("C:\\Users\\ada\\bots\\felix")).toBe("felix");
  });
});
