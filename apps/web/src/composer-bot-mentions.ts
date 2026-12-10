import type { BotId } from "@yunoo/contracts";

// Bot ids are slugs, so the text after `bot:` has no punctuation to trim.
const BOT_MENTION_PATTERN = /(?<![^\s,(["'])bot:([a-z0-9]+(?:-[a-z0-9]+)*)(?=\s|$)/gu;

export function formatComposerBotMention(botId: BotId): string {
  return `bot:${botId}`;
}

export interface ComposerBotMentionOccurrence {
  readonly botId: string;
  readonly source: string;
  readonly start: number;
  readonly end: number;
}

/** Finds the `bot:<id>` references that `formatComposerBotMention` writes. */
export function collectComposerBotMentions(
  text: string,
): ReadonlyArray<ComposerBotMentionOccurrence> {
  if (!text.includes("bot:")) return [];
  return Array.from(text.matchAll(BOT_MENTION_PATTERN), (match) => ({
    botId: match[1]!,
    source: match[0],
    start: match.index,
    end: match.index + match[0].length,
  }));
}

/** Takes the mentions of existing bots out of `prompt`; the first one is the bot that gets the task. */
export function takeComposerBotMention(
  prompt: string,
  isKnownBot: (botId: string) => boolean,
): { readonly prompt: string; readonly botId: BotId | null } {
  const mentions = collectComposerBotMentions(prompt).filter((mention) =>
    isKnownBot(mention.botId),
  );
  if (mentions.length === 0) return { prompt, botId: null };
  let rest = prompt;
  for (const mention of mentions.toReversed()) {
    const end = rest[mention.end] === " " ? mention.end + 1 : mention.end;
    rest = rest.slice(0, mention.start) + rest.slice(end);
  }
  return { prompt: rest, botId: mentions[0]!.botId as BotId };
}
