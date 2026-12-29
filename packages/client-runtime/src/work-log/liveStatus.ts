import { mFallback, msg, type M } from "gt-i18n";
import {
  liveThoughtLine,
  resolveWorkEntryToolPresentation,
  toolGroupAction,
  type WorkLogPresentationEntry,
} from "./presentation.ts";

/** What the conversation's last line says while the agent works. */
export interface LiveStatusActivity<Step> {
  /** The agent's newest short thought, already cut to one sentence. */
  readonly thought?: string;
  /** The step under way, when no thought explains it. */
  readonly step?: Step;
  /** Takes the place of a thought or a step, such as waiting on subagents. */
  readonly label?: string;
  /** The reply is being written, so it speaks for itself. */
  readonly replying?: true;
  /** The agent finished its turn while what it started still runs. */
  readonly ended?: true;
  /** How many subagents still run after that turn. */
  readonly waitingOn?: number;
}

/** One thing the agent sent since the last message it answers. */
export type LiveStatusItem<Step> =
  | { readonly kind: "reply"; readonly text: string; readonly streaming: boolean }
  | { readonly kind: "thought"; readonly text: string; readonly finished: boolean }
  | { readonly kind: "step"; readonly step: Step }
  | { readonly kind: "other" };

const MAX_THOUGHT_SOURCE = 4_000;
const MAX_THOUGHT_LENGTH = 120;
const ENDS_SENTENCE = /[.?!。！？]["'”’）」』)]?$/;

/** A thought as one short sentence, or null while it has none. */
export function shortThought(text: string, finished: boolean): string | null {
  // Codex titles each part of its reasoning; the newest title is what it does now.
  const titles = /^\s*\*\*/.test(text)
    ? text.slice(-MAX_THOUGHT_SOURCE).match(/^\s*\*\*[^*\r\n]+\*\*\s*$/gm)
    : null;
  const line = liveThoughtLine(titles?.at(-1) ?? text.slice(0, MAX_THOUGHT_SOURCE));
  if (line === "" || line.length > MAX_THOUGHT_LENGTH) return null;
  if (!titles && !finished && !ENDS_SENTENCE.test(line)) return null;
  return line.replace(/(?<![.。])[.。]$/, "");
}

/**
 * What the agent is doing, from what it already sent, newest first: its newest short thought, else
 * its newest step. Stops at the last message, which is just above the line.
 */
export function pickLiveActivity<Step>(
  newestFirst: Iterable<LiveStatusItem<Step>>,
): LiveStatusActivity<Step> {
  let newest = true;
  let step: { readonly value: Step } | undefined;
  for (const item of newestFirst) {
    if (item.kind === "reply") {
      if (newest && item.streaming) return { replying: true };
      if (item.text.trim() !== "") break;
    } else if (item.kind === "thought") {
      const thought = shortThought(item.text, item.finished);
      if (thought !== null) return { thought };
    } else if (item.kind === "step") {
      step ??= { value: item.step };
    }
    newest = false;
  }
  return step === undefined ? {} : { step: step.value };
}

/**
 * A step in plain words, without the command or the file: the line then holds still while the agent
 * runs one command after another.
 */
export function liveStepLabel(step: WorkLogPresentationEntry, resolve: M = mFallback): string {
  const presentation = resolveWorkEntryToolPresentation(
    { ...step, toolLifecycleStatus: "inProgress" },
    undefined,
    resolve,
  );
  if (presentation) return presentation.displayName;
  switch (toolGroupAction(step)) {
    case "read":
      return resolve(msg("Reading files"));
    case "edit":
      return resolve(msg("Editing files"));
    case "command":
      return resolve(msg("Running commands"));
    case "file-search":
    case "code-search":
      return resolve(msg("Searching the project"));
    case "search":
      return resolve(msg("Searching the web"));
    default: {
      const source = step.toolSource?.name;
      return source ? resolve(msg`Using ${{ source }}`) : resolve(msg("Working..."));
    }
  }
}
