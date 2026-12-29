import type { EnvironmentId } from "@yunoo/contracts";

import { asksInThread, type CodeWorkflow } from "../workflows.ts";
import { type EnvironmentAutomationItem, isAutomationItemWaiting } from "./automationInbox.ts";
import type { EnvironmentAutomation } from "./automations.ts";
import type { ShownBot } from "./shownBots.ts";

/** A bot by the machine it lives on: two machines can have a bot of one id. */
export interface AutomationBotRef {
  readonly environmentId: EnvironmentId;
  readonly botId: string;
}

/** What is known here of the bots, on every machine. */
export interface KnownBots {
  /** In the order the owner gave them. */
  readonly entries: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly bot: ShownBot;
  }>;
  /** The machines whose own list is here: a bot missing from it was deleted. */
  readonly read: ReadonlyArray<EnvironmentId>;
}

export type FoundBot = AutomationBotRef &
  (
    | { readonly state: "known"; readonly bot: ShownBot }
    | { readonly state: "deleted" }
    /** Its machine did not say, so it is not held to be deleted. */
    | { readonly state: "unknown" }
  );

/** Automations of a list, under one heading. */
export type AutomationSection = {
  /** Stays the same from one start to the next: whether it is folded is kept under it. */
  readonly key: string;
  readonly entries: ReadonlyArray<EnvironmentAutomation>;
} & (
  | { readonly kind: "bot"; readonly found: Exclude<FoundBot, { readonly state: "deleted" }> }
  | { readonly kind: "deleted" }
  | { readonly kind: "none" }
);

export interface AutomationsByBot {
  /** The bots in the owner's order, those not known here, the deleted ones, then no bot at all. */
  readonly sections: ReadonlyArray<AutomationSection>;
  /**
   * Those with no section, in their own order: their server does not say which bot they have, or
   * no automation has one, and headings would say nothing.
   */
  readonly rest: ReadonlyArray<EnvironmentAutomation>;
}

/**
 * The bots an automation wakes, in the order of its steps. Null when its server is too old to say:
 * that is not the same as having none.
 */
export function automationBots({
  automation,
  environmentId,
}: EnvironmentAutomation): ReadonlyArray<AutomationBotRef> | null {
  if (automation.stepBots !== undefined) {
    return automation.stepBots.map(({ bot, environment }) => ({
      environmentId: (environment as EnvironmentId | undefined) ?? environmentId,
      botId: bot,
    }));
  }
  if (automation.bots === undefined) return null;
  // It leaves out those of the linked machines, and a step whose bot is not chosen yet.
  if (automation.bots.length === 0 && automation.steps?.includes("bot") !== false) return null;
  return automation.bots.map((botId) => ({ environmentId, botId }));
}

export function findBot(known: KnownBots, ref: AutomationBotRef): FoundBot {
  const bot = known.entries.find(
    (entry) => entry.environmentId === ref.environmentId && entry.bot.id === ref.botId,
  )?.bot;
  if (bot !== undefined) return { ...ref, state: "known", bot };
  return { ...ref, state: known.read.includes(ref.environmentId) ? "deleted" : "unknown" };
}

const keyOfBot = ({ environmentId, botId }: AutomationBotRef) => `bot\n${environmentId}\n${botId}`;

/** Each automation once, under the first bot its steps wake. */
export function automationsByBot(
  entries: ReadonlyArray<EnvironmentAutomation>,
  known: KnownBots,
): AutomationsByBot {
  const byBot = new Map<
    string,
    {
      found: Extract<AutomationSection, { kind: "bot" }>["found"];
      entries: EnvironmentAutomation[];
    }
  >();
  const deleted: Array<EnvironmentAutomation> = [];
  const none: Array<EnvironmentAutomation> = [];
  const rest: Array<EnvironmentAutomation> = [];
  for (const entry of entries) {
    const bots = automationBots(entry);
    const [first] = bots ?? [];
    if (bots === null) rest.push(entry);
    else if (first === undefined) none.push(entry);
    else {
      const found = findBot(known, first);
      const key = keyOfBot(first);
      const same = byBot.get(key);
      if (found.state === "deleted") deleted.push(entry);
      else if (same === undefined) byBot.set(key, { found, entries: [entry] });
      else same.entries.push(entry);
    }
  }
  if (byBot.size === 0 && deleted.length === 0) return { sections: [], rest: entries };
  const rank = new Map(
    known.entries.map(({ bot, environmentId }, at) => [
      keyOfBot({ environmentId, botId: bot.id }),
      at,
    ]),
  );
  const rankOf = (key: string) => rank.get(key) ?? rank.size;
  return {
    sections: [
      ...Array.from(byBot, ([key, section]): AutomationSection => ({
        key,
        kind: "bot",
        ...section,
      })).sort((left, right) => rankOf(left.key) - rankOf(right.key)),
      ...(deleted.length === 0
        ? []
        : [{ key: "deleted", kind: "deleted", entries: deleted } as const]),
      ...(none.length === 0 ? [] : [{ key: "none", kind: "none", entries: none } as const]),
    ],
    rest,
  };
}

/** The same with only the automations `isShown` keeps, without the sections it empties. */
export function filterAutomationsByBot(
  { rest, sections }: AutomationsByBot,
  isShown: (entry: EnvironmentAutomation) => boolean,
): AutomationsByBot {
  return {
    sections: sections.flatMap((section) => {
      const entries = section.entries.filter(isShown);
      return entries.length === 0 ? [] : [{ ...section, entries }];
    }),
    rest: rest.filter(isShown),
  };
}

/**
 * An automation's name under the heading of its bot, without that bot's name in front: "Hugo: weekly
 * report" reads "Weekly report". Whole unless it starts with exactly that name, then a colon or a
 * dash. A dash stands between spaces, or it is part of a longer name ("Hugo-Marie").
 */
export function nameUnderBot(name: string, botName: string, locale: string): string {
  const lower = (text: string) => text.toLocaleLowerCase(locale);
  if (lower(name.slice(0, botName.length)) !== lower(botName)) return name;
  const left = /^(?:\s*[:：]\s*|\s+[-–—]\s+)(\S.*)$/su.exec(name.slice(botName.length))?.[1];
  if (left === undefined) return name;
  const [first = ""] = left;
  // "iPhone" and the like are written as they are.
  return /^\p{Ll}\p{Lu}/u.test(left)
    ? left
    : first.toLocaleUpperCase(locale) + left.slice(first.length);
}

/** What calls for the owner behind a folded heading, as the dot of a thread says it. */
export type AutomationCall = "input" | "failed";

/** The problems that last until the owner does something; the others pass by themselves. */
const LASTING_PROBLEMS = ["disconnected", "missingTool", "missingState", "missingLabel"];

const openItems = (
  { automation, environmentId }: EnvironmentAutomation,
  inbox: ReadonlyArray<EnvironmentAutomationItem>,
) =>
  inbox.flatMap((each) =>
    each.environmentId === environmentId &&
    each.item.automationId === automation.id &&
    isAutomationItemWaiting(each.item)
      ? [each.item]
      : [],
  );

/**
 * What the inbox says of a run of it that a failed step blocks, until its owner does something. The
 * run itself is only paused, as one that tries again by itself is.
 */
export const blockedRun = (
  entry: EnvironmentAutomation,
  inbox: ReadonlyArray<EnvironmentAutomationItem>,
) => openItems(entry, inbox).find((item) => item.kind === "runFailed");

/** Whether an agent of its last run asks something in its thread, which the inbox does not hold. */
export const isAskingInThread = ({ lastRun }: EnvironmentAutomation["automation"]) =>
  lastRun !== null && lastRun !== undefined && asksInThread(lastRun);

/** `inbox`: what automations tell their owner. Paused, it only calls for an answer. */
export function automationCall(
  entry: EnvironmentAutomation,
  inbox: ReadonlyArray<EnvironmentAutomationItem>,
): AutomationCall | null {
  const { automation } = entry;
  if (
    isAskingInThread(automation) ||
    openItems(entry, inbox).some(({ kind }) => kind === "approval")
  ) {
    return "input";
  }
  const status = automation.lastRun?.status;
  const isWrong =
    blockedRun(entry, inbox) !== undefined ||
    automation.cannotStart !== undefined ||
    status === "stopped" ||
    status === "unfinished" ||
    LASTING_PROBLEMS.includes(automation.problem ?? "");
  const isPaused = !automation.enabled && automation.publishedVersion !== null;
  return isWrong && !isPaused ? "failed" : null;
}

export const codeWorkflowCalls = ({
  calls,
  workflow,
}: CodeWorkflow): ReadonlyArray<AutomationCall> =>
  workflow.hasProblem === true || workflow.isFileGone === true ? [...calls, "failed"] : calls;

/** Each once, what waits for an answer first. */
export const callsOnce = (
  calls: ReadonlyArray<AutomationCall | null>,
): ReadonlyArray<AutomationCall> =>
  (["input", "failed"] as const).filter((call) => calls.includes(call));
