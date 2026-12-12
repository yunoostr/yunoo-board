import { describe, expect, it } from "vite-plus/test";

import { splitPromptIntoComposerSegments } from "./composer-editor-mentions";
import { takeComposerBotMention } from "./composer-bot-mentions";

const known = (id: string) => id === "arthur" || id === "camille";

describe("takeComposerBotMention", () => {
  it("takes the first mention out, returns its bot and leaves the others as text", () => {
    expect(takeComposerBotMention("bot:arthur fix the signup form", known)).toEqual({
      prompt: "fix the signup form",
      botId: "arthur",
    });
    expect(takeComposerBotMention("ask bot:camille to review bot:arthur ", known)).toEqual({
      prompt: "ask to review bot:arthur ",
      botId: "camille",
    });
  });

  it("leaves a bot that does not exist, and prompts without one, alone", () => {
    expect(takeComposerBotMention("bot:ghost hi", known)).toEqual({
      prompt: "bot:ghost hi",
      botId: null,
    });
    expect(takeComposerBotMention("the robot:arthur", known).botId).toBeNull();
  });
});

describe("project mentions", () => {
  it("are never taken as the bot to launch", () => {
    expect(takeComposerBotMention("project:31d0d885-a40c hi", () => true).botId).toBeNull();
  });

  it("become a chip like a bot once whitespace follows them", () => {
    expect(splitPromptIntoComposerSegments("do it in project:31d0d885-a40c now")[1]).toEqual({
      type: "bot",
      mentionId: "31d0d885-a40c",
      source: "project:31d0d885-a40c",
    });
  });
});

describe("bot mentions in the composer", () => {
  it("becomes a chip once whitespace follows it", () => {
    expect(splitPromptIntoComposerSegments("bot:arthur hi")[0]).toEqual({
      type: "bot",
      mentionId: "arthur",
      source: "bot:arthur",
    });
    expect(splitPromptIntoComposerSegments("bot:arthur")).toEqual([
      { type: "text", text: "bot:arthur" },
    ]);
  });
});
