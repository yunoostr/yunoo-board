import type { BotId, ProjectId } from "@yunoo/contracts";

// Bot ids are slugs and project ids are UUIDs, so the text after the prefix has no punctuation to trim.
const BOT_MENTION_PATTERN = /(?<![^\s,(["'])(bot|project):([a-z0-9]+(?:-[a-z0-9]+)*)(?=\s|$)/gu;

export function formatComposerBotMention(botId: BotId): string {
  return `bot:${botId}`;
}

export function formatComposerProjectMention(projectId: ProjectId): string {
  return `project:${projectId}`;
}

export interface ComposerBotMentionOccurrence {
  readonly kind: "bot" | "project";
  readonly mentionId: string;
  readonly source: string;
  readonly start: number;
  readonly end: number;
}

/** Finds the `bot:<id>` and `project:<id>` references the `@` menu writes. */
export function collectComposerBotMentions(
  text: string,
): ReadonlyArray<ComposerBotMentionOccurrence> {
  if (!text.includes("bot:") && !text.includes("project:")) return [];
  return Array.from(text.matchAll(BOT_MENTION_PATTERN), (match) => ({
    kind: match[1] as "bot" | "project",
    mentionId: match[2]!,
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
  const mention = collectComposerBotMentions(prompt).find(
    (candidate) => candidate.kind === "bot" && isKnownBot(candidate.mentionId),
  );
  if (mention === undefined) return { prompt, botId: null };
  const end = prompt[mention.end] === " " ? mention.end + 1 : mention.end;
  return {
    prompt: prompt.slice(0, mention.start) + prompt.slice(end),
    botId: mention.mentionId as BotId,
  };
}
