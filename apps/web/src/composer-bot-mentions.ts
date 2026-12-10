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

/** Takes the first mention of an existing bot out of `prompt`; the bot it names gets the task. Later ones stay as text. */
export function takeComposerBotMention(
  prompt: string,
  isKnownBot: (botId: string) => boolean,
): { readonly prompt: string; readonly botId: BotId | null } {
  const mention = collectComposerBotMentions(prompt).find((candidate) =>
    isKnownBot(candidate.botId),
  );
  if (mention === undefined) return { prompt, botId: null };
  const end = prompt[mention.end] === " " ? mention.end + 1 : mention.end;
  return {
    prompt: prompt.slice(0, mention.start) + prompt.slice(end),
    botId: mention.botId as BotId,
  };
}
