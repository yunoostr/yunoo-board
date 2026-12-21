/**
 * The line under a chat header's title. A transient status (connection, sync) comes first. A bot's
 * thread then names what it waits for, its task, or the bot's role on the bot's chat; a thread with no bot names where it lives.
 */
export function threadHeaderSubtitle(input: {
  readonly statusLabel: string | null;
  /** Whether the thread's bot is known; a deleted bot reads as a thread with no bot. */
  readonly hasBot: boolean;
  readonly needsDecision: boolean;
  /** The bot's role, on the bot's chat: it stands for the task there. */
  readonly botRole?: string | null;
  readonly waitingLabel: string;
  readonly issueKey: string | undefined;
  readonly threadTitle: string;
  readonly projectTitle: string | null;
  readonly environmentLabel: string | null;
  /** Several environments are linked, so a thread names its own. */
  readonly showEnvironment: boolean;
  readonly originLabel: string | null;
}): string {
  if (input.statusLabel !== null) return input.statusLabel;
  if (input.hasBot) {
    return input.needsDecision
      ? input.waitingLabel
      : input.botRole
        ? input.botRole
        : [input.issueKey, input.threadTitle].filter(Boolean).join(" · ");
  }
  return [
    input.projectTitle,
    input.showEnvironment ? input.environmentLabel : null,
    input.originLabel,
  ]
    .filter(Boolean)
    .join(" · ");
}
