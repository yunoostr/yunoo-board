// What a bot does with automations: it prepares a change apart from the owner's draft, tries it
// without writing, reads what happened, and pauses. Nothing here applies a proposal, publishes,
// turns on, resumes or deletes: those are the owner's, and a bot's tool is given this service alone.
import {
  AUTOMATION_LIMITS,
  type Automation,
  AutomationGraph,
  AutomationGraphError,
  AutomationGraphTooLargeError,
  type AutomationHistoryResult,
  type AutomationHistoryRun,
  AutomationId,
  AutomationLink,
  AutomationName,
  type AutomationNames,
  AutomationNotFoundError,
  type AutomationProblem,
  automationGraphText,
  automationProblems,
  AutomationRunError,
  AutomationsDisabledError,
  AutomationStep,
  AutomationStorageError,
  type AutomationSummary,
  AutomationTrigger,
  AutomationTryResult,
  type Bot,
  BotId,
  EMPTY_AUTOMATION_GRAPH,
  ThreadId,
  WITHHELD,
} from "@yunoo/contracts";
import * as Brand from "effect/Brand";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import * as Bots from "../bots/Bots.ts";
import { spaceMates } from "../bots/spaceMates.ts";
import { unattended, type Unattended } from "../bots/threadChain.ts";
import * as RunAppData from "../composio/RunAppData.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as KnownSecrets from "../secrets/KnownSecrets.ts";
import * as ServerSettings from "../serverSettings.ts";
import { wholeText } from "../workflows/workflow.ts";
import * as AutomationHistory from "./AutomationHistory.ts";
import * as AutomationRuns from "./AutomationRuns.ts";
import * as Automations from "./Automations.ts";
import {
  type AutomationFormat,
  fieldsText,
  FORMAT_RULES,
  START_FORMATS,
  startFormat,
  STEP_FORMATS,
  stepFormat,
} from "./automationFormats.ts";
import {
  allProposals,
  appliedName,
  encodeGraph,
  isStale,
  proposalEnds,
  proposalOf,
  type ProposalRow,
  readFailed,
  writeFailed,
} from "./proposalRows.ts";

/** The bot that asks, and the thread it works in. Only `proposerOf` makes one. */
export type Proposer = Brand.Branded<
  { readonly botId: BotId; readonly threadId: ThreadId },
  "yunoo/automations/Proposer"
>;
const Proposer = Brand.nominal<Proposer>();

type Fields = { readonly [name: string]: Schema.Json };

/**
 * One change to a proposal. A step or a start is given by the fields to set: those left out stay as
 * they are, and null takes one away.
 */
export type ProposalChange =
  | { readonly type: "setStart"; readonly start: Fields }
  | { readonly type: "setStep"; readonly step: Fields & { readonly id: string } }
  | { readonly type: "removeStep"; readonly step: string }
  | { readonly type: "link"; readonly link: AutomationLink }
  | { readonly type: "unlink"; readonly link: AutomationLink }
  /** What a start does while a run is not over; null goes back to what the start itself does. */
  | { readonly type: "setWhileRunning"; readonly to: string | null }
  | { readonly type: "rename"; readonly name: string }
  /** What the bot tells the owner about it. */
  | { readonly type: "say"; readonly message: string };

/** Why a bot's request was refused, for it to know what to do next. */
export class AutomationProposalError extends Schema.TaggedError<AutomationProposalError>()(
  "AutomationProposalError",
  {
    code: Schema.Literals([
      "denied",
      "taken",
      "refusedByOwner",
      "stale",
      "withheld",
      "invalid",
      "tooMany",
      "tooLong",
    ]),
    problem: Schema.String,
  },
) {
  override get message(): string {
    return this.problem;
  }
}

/** A proposal as its bot reads it. */
export interface Proposal {
  readonly botId: BotId;
  /** Null once that thread was deleted. */
  readonly threadId: ThreadId | null;
  readonly message: string | null;
  /** The owner changed the draft or published since it was started. */
  readonly isStale: boolean;
  readonly lastTry: { readonly at: string; readonly result: AutomationTryResult } | null;
  readonly updatedAt: string;
}

/** An automation as a bot reads it, known secrets withheld. */
export interface ReadAutomation {
  readonly id: AutomationId;
  readonly name: string;
  /** It is only proposed: the owner has no such automation yet. */
  readonly isNew: boolean;
  readonly enabled: boolean;
  /** The bot's proposal, or the owner's draft while it has none. */
  readonly graph: AutomationGraph;
  /** What keeps it from being published as it is. */
  readonly problems: ReadonlyArray<AutomationProblem>;
  /** What runs now, when that is not the owner's draft. */
  readonly published: AutomationGraph | null;
  readonly proposal: Proposal | null;
  /** The other bot that prepares a change to it. */
  readonly takenBy: string | null;
  /** What became of the bot's last proposal, while it has no other: `applied`, `kept`, `refused`. */
  readonly decided: { readonly outcome: string; readonly at: string } | null;
}

export type ListedAutomation = Pick<AutomationSummary, "id" | "name" | "enabled"> & {
  /** The types of what starts it and of its steps, as it runs. */
  readonly trigger: string | null;
  readonly steps: ReadonlyArray<string>;
  readonly isNew: boolean;
  readonly lastRun: { readonly status: string; readonly startedAt: string } | null;
  /** The bot that prepares a change to it, unnamed when it is of another space. */
  readonly proposedBy: BotId | "another bot" | null;
};

type ProposalError =
  | Automations.AutomationError
  | AutomationProposalError
  | Effect.Error<ReturnType<AutomationRuns.AutomationRuns["Service"]["tryForBot"]>>;

export class AutomationProposals extends Context.Service<
  AutomationProposals,
  {
    /** The owner's automations, and the new ones this bot proposes. */
    readonly list: (by: Proposer) => Effect.Effect<ReadonlyArray<ListedAutomation>, ProposalError>;
    readonly read: (by: Proposer, id: AutomationId) => Effect.Effect<ReadAutomation, ProposalError>;
    /** A proposal for a new automation, empty but for `changes`: with one refused, there is none. */
    readonly create: (
      by: Proposer,
      name: string,
      changes?: ReadonlyArray<ProposalChange>,
    ) => Effect.Effect<ReadAutomation, ProposalError>;
    /**
     * Changes the bot's proposal, in order and all or none; the first change starts one from the
     * owner's draft.
     */
    readonly change: (
      by: Proposer,
      id: AutomationId,
      changes: ReadonlyArray<ProposalChange>,
    ) => Effect.Effect<ReadAutomation, ProposalError>;
    /** Drops what the bot had prepared for an automation, to start from its draft as it is now. */
    readonly startOver: (
      by: Proposer,
      id: AutomationId,
    ) => Effect.Effect<ReadAutomation, ProposalError>;
    /** Walks the proposal, or the draft while there is none, writing nothing. */
    readonly tryIt: (
      by: Proposer,
      id: AutomationId,
      item?: string,
    ) => Effect.Effect<AutomationTryResult, ProposalError>;
    readonly history: (
      by: Proposer,
      id: AutomationId,
      before?: string,
    ) => Effect.Effect<AutomationHistoryResult, ProposalError>;
    /** What a step can name: the bots, and a project's states and labels, null when unknown. */
    readonly names: (
      by: Proposer,
      project?: string,
    ) => Effect.Effect<
      AutomationNames & { readonly bots: ReadonlyArray<Pick<Bot, "id" | "name">> },
      ProposalError
    >;
    /** Pauses it as its owner would. False when it was paused already. */
    readonly pause: (by: Proposer, id: AutomationId) => Effect.Effect<boolean, ProposalError>;
  }
>()("yunoo/automations/AutomationProposals") {}

/** Changes a bot may ask for in an hour, a pause included: a large automation takes about fifty. */
export const CHANGES_PER_HOUR = 200;
/** Changes one call may hold. */
export const CHANGES_AT_ONCE = 50;
/** Tries a bot may make in an hour: each reads the owner's services. */
export const TRIES_PER_HOUR = 20;
/** Automations a bot may read in an hour: each asks the owner's tracker what it can watch. */
export const READS_PER_HOUR = 200;
/** Times a bot may read a project's states and labels in an hour. */
export const LOOKUPS_PER_HOUR = 60;
/** New automations one bot may have waiting for the owner. */
export const NEW_AT_MOST = 20;
/** A change to an automation nobody touched for this long is dropped, as is how one ended. */
const KEPT_FOR = Duration.days(30);
/** What a bot may tell the owner of a proposal. */
const MESSAGE_AT_MOST = 2_000;

const TryJson = Schema.fromJsonString(AutomationTryResult);
const encodeTry = Schema.encodeEffect(TryJson);
const encodeStep = Schema.encodeEffect(AutomationStep);
const decodeStep = Schema.decodeUnknownEffect(AutomationStep);
const encodeStart = Schema.encodeEffect(Schema.NullOr(AutomationTrigger));
const decodeStart = Schema.decodeUnknownEffect(AutomationTrigger);
const asFields = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Json));
const isName = Schema.is(AutomationName);

const refused = (code: AutomationProposalError["code"], problem: string) =>
  new AutomationProposalError({ code, problem });
const invalid = (problem: string) => refused("invalid", problem);

const UNATTENDED: { readonly [why in Unattended["why"]]: string } = {
  lost: "What started this work can no longer be traced",
  workflow: "An automation or a workflow started this work, not the owner",
  automatic:
    "A scheduled task, a workflow or something being watched asked for this work, not the owner",
};

/**
 * The bot of `threadId`, unless no person is behind what it works on: such a bot reads what others
 * wrote, and could change what starts it.
 */
export const proposerOf = Effect.fn("AutomationProposals.proposerOf")(function* (
  threadId: ThreadId,
) {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const own = yield* threads.getThreadShell(threadId);
  if (own?.botId === undefined) {
    return yield* refused("denied", "Only a bot's own task works on automations.");
  }
  const alone = yield* unattended(threads, own).pipe(
    Effect.catchTags({ SqlError: (cause) => Effect.fail(readFailed(cause)) }),
  );
  if (alone !== null) {
    return yield* refused(
      "denied",
      `${UNATTENDED[alone.why]}, so it does not work on automations. Tell the owner what you would change, and ask them to write to you ${
        alone.forGood
          ? "in your main chat or in a new thread: an answer here changes nothing."
          : "here if they want it."
      }`,
    );
  }
  return Proposer({ botId: own.botId, threadId });
});

/** `before` with `given` on top: null takes a field away. */
const merged = (before: Fields, given: Fields): Fields =>
  Object.fromEntries(Object.entries({ ...before, ...given }).filter(([, value]) => value !== null));

const sameLink = (left: AutomationLink) => (right: AutomationLink) =>
  left.from === right.from && left.to === right.to && left.branch === right.branch;

/** The settings to change: another type has none of those of the type before. */
const keptFor = (before: Fields, given: Fields, always: Fields = {}): Fields =>
  given["type"] === undefined || given["type"] === before["type"] ? before : always;

/**
 * Whether `given` is written as `type` asks. A graph keeps a type, a field or a value it does not
 * know, for a newer version's: from a bot, each is a mistake, told with what was expected.
 */
const checkedFields = (
  what: "start" | "step",
  type: Schema.Json | undefined,
  given: Fields,
): Effect.Effect<AutomationFormat | undefined, AutomationProposalError> => {
  const formats = what === "start" ? START_FORMATS : STEP_FORMATS;
  const types = Object.keys(formats).join(", ");
  if (type === undefined) return Effect.fail(invalid(`A new ${what} needs a type: ${types}.`));
  const format =
    typeof type !== "string" ? undefined : what === "start" ? startFormat(type) : stepFormat(type);
  if (format === undefined) {
    return given["type"] === undefined
      ? Effect.undefined
      : Effect.fail(invalid(`No ${what} has the type ${JSON.stringify(type)}. Types: ${types}.`));
  }
  const known = [
    ...(what === "step" ? ["id", "title"] : []),
    "type",
    ...Object.keys(format.fields),
  ];
  const unknown = Object.entries(given).find(
    ([name, value]) => value !== null && !known.includes(name),
  );
  return unknown === undefined
    ? Effect.succeed(format)
    : Effect.fail(
        invalid(`There is no field "${unknown[0]}". ${fieldsText(String(type), format)}`),
      );
};

/** Why fields do not decode, with what they take. */
const misfit =
  (type: Schema.Json | undefined, format: AutomationFormat | undefined) =>
  (error: Schema.SchemaError) =>
    invalid(
      format === undefined
        ? error.message
        : `${error.message}\n${fieldsText(String(type), format)} ${FORMAT_RULES[0]}`,
    );

/** `graph` with one change made to it. */
const changed = Effect.fnUntraced(function* (graph: AutomationGraph, change: ProposalChange) {
  switch (change.type) {
    case "setStart": {
      const before = Option.getOrElse(asFields(yield* encodeStart(graph.trigger)), () => ({}));
      const kept = keptFor(before, change.start);
      const start = merged(kept, change.start);
      const format = yield* checkedFields("start", start["type"], change.start);
      const trigger = yield* Effect.mapError(decodeStart(start), misfit(start["type"], format));
      return { ...graph, trigger };
    }
    case "setStep": {
      const { id } = change.step;
      const known = graph.steps.find((each) => each.id === id);
      const title = { title: known?.title ?? "" };
      const before =
        known === undefined
          ? title
          : Option.getOrElse(asFields(yield* encodeStep(known)), () => title);
      const fields = merged(keptFor(before, change.step, title), change.step);
      const format = yield* checkedFields("step", fields["type"], change.step);
      const step = yield* Effect.mapError(decodeStep(fields), misfit(fields["type"], format));
      return {
        ...graph,
        steps:
          known === undefined
            ? [...graph.steps, step]
            : graph.steps.map((each) => (each.id === id ? step : each)),
      };
    }
    case "removeStep": {
      if (!graph.steps.some((each) => each.id === change.step)) {
        return yield* invalid(`There is no step "${change.step}".`);
      }
      return {
        ...graph,
        steps: graph.steps.filter((each) => each.id !== change.step),
        links: graph.links.filter((each) => each.from !== change.step && each.to !== change.step),
      };
    }
    case "link":
      return { ...graph, links: [...graph.links, change.link] };
    case "unlink": {
      const isIt = sameLink(change.link);
      if (!graph.links.some(isIt)) {
        return yield* invalid(
          `No link goes from "${change.link.from}" to "${change.link.to}"${change.link.branch === undefined ? "" : ` on "${change.link.branch}"`}.`,
        );
      }
      return { ...graph, links: graph.links.filter((each) => !isIt(each)) };
    }
    case "setWhileRunning": {
      const { whileRunning: _before, ...rest } = graph;
      return change.to === null ? rest : { ...rest, whileRunning: change.to };
    }
    case "rename":
      return isName(change.name.trim())
        ? graph
        : yield* invalid(`A name has 1 to ${AUTOMATION_LIMITS.name} characters.`);
    case "say":
      return change.message.length <= MESSAGE_AT_MOST
        ? graph
        : yield* refused(
            "tooLong",
            `A message to the owner has ${MESSAGE_AT_MOST} characters at most.`,
          );
  }
});

/** The settings whose value this version does not know. */
const unknownValues = (graph: AutomationGraph) =>
  automationProblems(graph, { publishing: true }).flatMap(({ code, step, detail }) =>
    code === "unsupported" && detail !== undefined ? [{ step, detail }] : [],
  );

/** What an automation made of a scheduled task has of the task, as text. */
const taskParts = ({ trigger, steps }: AutomationGraph) =>
  automationGraphText({
    trigger: trigger?.type === "scheduledTask" ? trigger : null,
    steps: steps.filter((step) => step.type === "prompt"),
    links: [],
  });

/** Whether a mark that stands for a secret is in it: saved, it would take that secret's place. */
const holdsMark = (change: ProposalChange) => JSON.stringify(change).includes(WITHHELD);

/** `graph` with `change` made to it, or why it cannot be. */
const oneChange = Effect.fnUntraced(function* (graph: AutomationGraph, change: ProposalChange) {
  if (holdsMark(change)) {
    return yield* refused(
      "withheld",
      `"${WITHHELD}" stands for a secret you cannot read. Leave that field out to keep it as it is, or write it without the secret.`,
    );
  }
  const next = yield* changed(graph, change).pipe(
    Effect.catchTags({ SchemaError: (error) => Effect.fail(invalid(error.message)) }),
  );
  if (next === graph) return next;
  if (taskParts(next) !== taskParts(graph)) {
    return yield* invalid(
      "This automation is a scheduled task: only the owner changes when it starts and what it sends. Steps can be added around that.",
    );
  }
  const problems = automationProblems(next, { publishing: false });
  if (problems.length > 0) return yield* new AutomationGraphError({ problems });
  // One the owner's draft has already, from a newer version, is not the bot's to correct.
  const before = unknownValues(graph);
  const wrong = unknownValues(next).find(
    ({ step, detail }) => !before.some((each) => each.step === step && each.detail === detail),
  );
  if (wrong === undefined) return next;
  const type = next.steps.find(({ id }) => id === wrong.step)?.type;
  const format =
    type !== undefined ? stepFormat(type) : next.trigger && startFormat(next.trigger.type);
  return yield* invalid(
    wrong.detail === "whileRunning" || wrong.detail === "branch" || !format
      ? `"${wrong.detail}" cannot have this value. ${FORMAT_RULES.join(" ")}`
      : `"${wrong.detail}" of "${wrong.step}" cannot have this value. ${fieldsText(type ?? "It", format)}`,
  );
});

/** What a refusal calls a change, for the bot to find it in its list. */
const placeOf = (change: ProposalChange) => {
  switch (change.type) {
    case "setStep":
      return `step "${change.step.id}"`;
    case "removeStep":
      return `removeStep "${change.step}"`;
    case "link":
    case "unlink":
      return `${change.type} "${change.link.from}" to "${change.link.to}"`;
    case "setStart":
      return "start";
    case "setWhileRunning":
      return "whileRunning";
    case "rename":
      return "rename";
    case "say":
      return "message";
  }
};

/** The name `changes` give, and what they tell the owner; undefined where they say nothing of it. */
const renamed = (changes: ReadonlyArray<ProposalChange>) =>
  changes.flatMap((change) => (change.type === "rename" ? [change.name.trim()] : [])).at(-1);
const told = (changes: ReadonlyArray<ProposalChange>) =>
  changes.flatMap((change) => (change.type === "say" ? [change.message] : [])).at(-1);

/** `graph` with every change made to it in order; the first that cannot be is named. */
const allChanges = Effect.fnUntraced(function* (
  graph: AutomationGraph,
  changes: ReadonlyArray<ProposalChange>,
) {
  let next = graph;
  for (const [index, change] of changes.entries()) {
    const placed = (code: AutomationProposalError["code"], message: string) =>
      refused(
        code,
        `Change ${index + 1} of ${changes.length}, ${placeOf(change)}: ${message}${changes.length === 1 ? "" : " None of the changes was made."}`,
      );
    next = yield* oneChange(next, change).pipe(
      Effect.mapError((error) =>
        placed(error._tag === "AutomationGraphError" ? "invalid" : error.code, error.message),
      ),
    );
  }
  return next;
});

/** A refusal as a bot reads it: one can name a step by its title, or quote what was stored. */
const withheldIn = (mask: KnownSecrets.Mask, error: ProposalError): ProposalError => {
  switch (error._tag) {
    case "AutomationGraphError":
      return new AutomationGraphError({
        problems: error.problems.map((problem) => mask.json(problem)),
      });
    case "AutomationProposalError":
      return refused(error.code, mask.text(error.problem));
    case "AutomationRunError": {
      const { problem, code, trouble, service, toolMissing } = error;
      return new AutomationRunError({
        problem: mask.text(problem),
        ...(code === undefined ? {} : { code }),
        ...(trouble === undefined ? {} : { trouble }),
        ...(service === undefined ? {} : { service }),
        ...(toolMissing === undefined ? {} : { toolMissing }),
      });
    }
    case "AutomationStorageError":
      return new AutomationStorageError({
        operation: error.operation,
        cause: mask.text(wholeText(error.cause)),
      });
    case "AutomationsDisabledError":
    case "AutomationNotFoundError":
    case "AutomationGraphTooLargeError":
    case "AutomationConflictError":
    case "AutomationNotPublishedError":
    case "AutomationLossError":
    case "AutomationPausedError":
      return error;
  }
};

/** How a run went, without what it was about, received or wrote. */
const withoutData = (run: AutomationHistoryRun, why: string): AutomationHistoryRun => ({
  kind: "run",
  runId: run.runId,
  version: run.version,
  status: run.status,
  startedAt: run.startedAt,
  endedAt: run.endedAt,
  ...(run.pausedBeforeStart === undefined ? {} : { pausedBeforeStart: run.pausedBeforeStart }),
  resumesAt: run.resumesAt,
  did: run.did.map(({ step, type, action, count }) => ({
    step,
    type,
    ...(action === undefined ? {} : { action }),
    count,
  })),
  ...(run.at === undefined ? {} : { at: run.at }),
  ...(run.atType === undefined ? {} : { atType: run.atType }),
  ...(run.failed === undefined
    ? {}
    : {
        failed: {
          step: run.failed.step,
          tries: run.failed.tries,
          ...(run.failed.failure === undefined
            ? {}
            : { failure: { code: run.failed.failure.code } }),
        },
      }),
  detail: why,
});

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;
  const automations = yield* Automations.Automations;
  const runs = yield* AutomationRuns.AutomationRuns;
  const pages = yield* AutomationHistory.AutomationHistory;
  const runData = yield* RunAppData.RunAppData;
  const bots = yield* Bots.Bots;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const secrets = yield* KnownSecrets.mask;
  const nowIso = Effect.map(DateTime.now, DateTime.formatIso);

  const requireOn = serverSettings.getSettings.pipe(
    Effect.map((settings) => settings.automationsEnabled),
    Effect.orElseSucceed(() => false),
    Effect.flatMap((on) => (on ? Effect.void : Effect.fail(new AutomationsDisabledError()))),
  );

  // In memory: a restart lets a bot start its hour again.
  const asked = new Map<string, ReadonlyArray<number>>();
  /** Counts `more` of `what` for this bot, or refuses them past `most` in the last hour. */
  const counted = Effect.fnUntraced(function* (
    { botId }: Proposer,
    what: "changes" | "tries" | "reads" | "lookups",
    most: number,
    more = 1,
  ) {
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    const key = `${what} ${botId}`;
    const recent = (asked.get(key) ?? []).filter(
      (at) => at > now - Duration.toMillis(Duration.hours(1)),
    );
    // Once this one is an hour old, there is room for them all.
    const last = recent[recent.length + more - most - 1];
    if (last !== undefined) {
      const minutes = Math.ceil(
        Duration.toMinutes(Duration.millis(last + Duration.toMillis(Duration.hours(1)) - now)),
      );
      return yield* refused(
        "tooMany",
        `A bot may make ${most} ${what} an hour, and you made ${recent.length}. Go on in ${minutes} minutes.`,
      );
    }
    asked.set(key, [...recent, ...Array.from({ length: more }, () => now)]);
  });

  const nameOf = (botId: BotId) =>
    bots.get(botId).pipe(
      Effect.map((bot) => bot.name),
      Effect.orElseSucceed(() => "Another bot"),
    );

  const stored = Effect.provideService(SqlClient.SqlClient, sql);
  /** The bots of this one's space: it names, and gives work to, no other. */
  const matesOf = ({ botId }: Proposer) =>
    spaceMates(botId).pipe(stored, Effect.mapError(readFailed));
  const mateNameOf = Effect.fnUntraced(function* (by: Proposer, botId: BotId) {
    return (yield* matesOf(by))(botId) ? yield* nameOf(botId) : "Another bot";
  });
  /** What a step gives a bot is that bot's to do: one of another space is left as the owner has it. */
  const requireMates = Effect.fnUntraced(function* (
    by: Proposer,
    before: AutomationGraph,
    next: AutomationGraph,
  ) {
    const isMate = yield* matesOf(by);
    const isElsewhereMate = yield* spaceMates(null).pipe(stored, Effect.mapError(readFailed));
    const outside = next.steps.find(
      (step) =>
        step.type === "bot" &&
        step.bot !== undefined &&
        !(step.environment === undefined ? isMate : isElsewhereMate)(step.bot) &&
        // A step no change named is the same one.
        !before.steps.includes(step),
    );
    if (outside === undefined) return;
    return yield* invalid(
      `The bot of step "${outside.id}" is not in your space, so you can't give it work or change what it is given. Name a bot the formats list, or tell the owner, who can. None of the changes was made.`,
    );
  });
  const rowOf = (id: AutomationId) => stored(proposalOf(id));

  /** How this bot's last proposal under `id` ended. */
  const endOf = Effect.fnUntraced(function* (by: Proposer, id: AutomationId) {
    const [end] = yield* stored(proposalEnds(id));
    return end?.botId === by.botId ? { outcome: end.outcome, at: end.at } : null;
  });

  /** The automation, or null for one that is only proposed by this bot. */
  const automationOf = Effect.fnUntraced(function* (
    by: Proposer,
    id: AutomationId,
    row: ProposalRow | undefined,
  ) {
    if (row?.automation === null) {
      yield* requireOn;
      return row.botId === by.botId ? null : yield* new AutomationNotFoundError({ id });
    }
    return yield* automations.find({ id }).pipe(
      Effect.catchTags({
        AutomationNotFoundError: (error) =>
          Effect.flatMap(endOf(by, id), (end) =>
            Effect.fail(
              end?.outcome === "refused"
                ? refused(
                    "refusedByOwner",
                    "The owner refused this automation you prepared, so it is gone. Ask them what they want instead before you prepare another.",
                  )
                : error,
            ),
          ),
      }),
    );
  });

  const shown = Effect.fnUntraced(function* (
    by: Proposer,
    id: AutomationId,
    row: ProposalRow | undefined,
    automation: Automation | null,
  ) {
    const own = row?.botId === by.botId ? row : undefined;
    const mask = yield* secrets;
    const graph = own?.graph ?? automation?.draft.graph ?? EMPTY_AUTOMATION_GRAPH;
    const published = automation?.published ?? null;
    // Told now: found out only when the owner applies it, they would be the one to be refused.
    const problems = [
      ...automationProblems(graph, { publishing: true }),
      ...(yield* runs.publishProblems(id, graph, true)),
    ];
    const thread =
      own === undefined
        ? null
        : yield* threads
            .getThreadShell(own.threadId)
            .pipe(Effect.orElseSucceed(() => ({ deletedAt: null })));
    return {
      id,
      name: mask.text(own === undefined ? (automation?.name ?? "") : appliedName(own)),
      isNew: automation === null,
      enabled: automation?.enabled ?? false,
      graph: KnownSecrets.maskedGraph(mask, graph),
      problems: problems.map((problem) => mask.json(problem)),
      published:
        published === null ||
        automation === null ||
        automationGraphText(published) === automationGraphText(automation.draft.graph)
          ? null
          : KnownSecrets.maskedGraph(mask, published),
      proposal:
        own === undefined
          ? null
          : {
              botId: own.botId,
              threadId: thread === null || thread.deletedAt != null ? null : own.threadId,
              message: own.message === null ? null : mask.text(own.message),
              isStale: isStale(own),
              lastTry:
                own.lastTry === null || own.triedAt === null
                  ? null
                  : { at: own.triedAt, result: AutomationRuns.maskedTry(mask, own.lastTry) },
              updatedAt: own.updatedAt,
            },
      takenBy: row === undefined || own !== undefined ? null : yield* mateNameOf(by, row.botId),
      decided: own === undefined ? yield* endOf(by, id) : null,
    } satisfies ReadAutomation;
  });

  const readIt = Effect.fnUntraced(function* (by: Proposer, id: AutomationId) {
    const row = yield* rowOf(id);
    return yield* shown(by, id, row, yield* automationOf(by, id, row));
  });

  const notTaken = Effect.fnUntraced(function* (by: Proposer, row: ProposalRow | undefined) {
    if (row === undefined || row.botId === by.botId) return;
    return yield* refused(
      "taken",
      `${yield* mateNameOf(by, row.botId)} already prepares a change to this automation. Tell the owner, who applies or refuses it first.`,
    );
  });

  const fitting = (changes: ReadonlyArray<ProposalChange>) =>
    changes.length > CHANGES_AT_ONCE
      ? Effect.fail(refused("tooMany", `One call takes ${CHANGES_AT_ONCE} changes at most.`))
      : Effect.void;

  const saved = Effect.fnUntraced(function* (graph: AutomationGraph) {
    const json = yield* encodeGraph(graph).pipe(Effect.mapError(writeFailed));
    const bytes = new TextEncoder().encode(json).byteLength;
    if (bytes > AUTOMATION_LIMITS.graphBytes) {
      return yield* new AutomationGraphTooLargeError({ bytes });
    }
    return json;
  });

  /** Reads what a change is based on and makes it at once, so two of them cannot cross. */
  const transaction = <A>(change: Effect.Effect<A, ProposalError | SqlError.SqlError>) =>
    sql
      .withTransaction(change)
      .pipe(Effect.catchTags({ SqlError: (cause) => Effect.fail(writeFailed(cause)) }));

  const forgetOld = Effect.gen(function* () {
    const since = DateTime.formatIso(DateTime.subtractDuration(yield* DateTime.now, KEPT_FOR));
    // A new one stays until the owner decides: it is nowhere else.
    yield* sql`
      DELETE FROM automation_proposals WHERE updated_at < ${since} AND automation_id IS NOT NULL
    `;
    yield* sql`DELETE FROM automation_proposal_ends WHERE ended_at < ${since}`;
    yield* automations.touched;
  }).pipe(Effect.catchCause((cause) => Effect.logWarning("Old proposals were not dropped", cause)));
  yield* forgetOld.pipe(Effect.repeat(Schedule.spaced("1 day")), Effect.forkScoped);

  const service: AutomationProposals["Service"] = {
    list: Effect.fn("AutomationProposals.list")(function* (by) {
      const { automations: listed } = yield* automations.list;
      const proposals = yield* stored(allProposals());
      const mask = yield* secrets;
      const isMate = yield* matesOf(by);
      const proposerOf = (id: AutomationId) => {
        const proposer = proposals.find((each) => each.automation === id)?.botId;
        if (proposer === undefined) return null;
        return isMate(proposer) ? proposer : ("another bot" as const);
      };
      return [
        ...listed.map(({ id, name, enabled, trigger, steps, lastRun }) => ({
          id,
          name: mask.text(name),
          enabled,
          trigger: trigger ?? null,
          steps: steps ?? [],
          isNew: false,
          lastRun:
            lastRun == null ? null : { status: lastRun.status, startedAt: lastRun.startedAt },
          proposedBy: proposerOf(id),
        })),
        ...proposals
          .filter((each) => each.automation === null && each.botId === by.botId)
          .map(({ id, name, botId }) => ({
            id,
            name: mask.text(name),
            enabled: false,
            trigger: null,
            steps: [],
            isNew: true,
            lastRun: null,
            proposedBy: botId,
          })),
      ];
    }),

    read: Effect.fn("AutomationProposals.read")(function* (by, id) {
      yield* requireOn;
      yield* counted(by, "reads", READS_PER_HOUR);
      return yield* readIt(by, id);
    }),

    create: Effect.fn("AutomationProposals.create")(function* (by, given, changes = []) {
      yield* requireOn;
      yield* fitting(changes);
      yield* counted(by, "changes", CHANGES_PER_HOUR);
      const named = yield* changed(EMPTY_AUTOMATION_GRAPH, { type: "rename", name: given }).pipe(
        Effect.catchTags({ SchemaError: (error) => Effect.fail(invalid(error.message)) }),
      );
      const next = yield* allChanges(named, changes);
      yield* requireMates(by, named, next);
      const graph = yield* saved(next);
      const id = AutomationId.make(yield* random.uuidV4());
      const now = yield* nowIso;
      yield* transaction(
        Effect.gen(function* () {
          const waiting = yield* sql`
            SELECT 1 FROM automation_proposals
            WHERE bot_id = ${by.botId} AND automation_id IS NULL
          `;
          if (waiting.length >= NEW_AT_MOST) {
            return yield* refused(
              "tooMany",
              `${NEW_AT_MOST} new automations you prepared already wait for the owner, and you may have no more. Ask them to decide on those in the app, or change one of them.`,
            );
          }
          yield* sql`
            INSERT INTO automation_proposals (
              proposal_id, bot_id, thread_id, name, graph_json, message, created_at, updated_at
            ) VALUES (
              ${id}, ${by.botId}, ${by.threadId}, ${renamed(changes) ?? given.trim()}, ${graph},
              ${told(changes) ?? null}, ${now}, ${now}
            )
          `;
          yield* counted(by, "changes", CHANGES_PER_HOUR, changes.length);
        }),
      );
      yield* automations.touched;
      return yield* readIt(by, id);
    }),

    change: Effect.fn("AutomationProposals.change")(function* (by, id, changes) {
      yield* requireOn;
      if (changes.length === 0) return yield* invalid("Give at least one change.");
      yield* fitting(changes);
      // A list refused counts for one: the bot corrects it and gives it again.
      yield* counted(by, "changes", CHANGES_PER_HOUR);
      yield* transaction(
        Effect.gen(function* () {
          const row = yield* rowOf(id);
          const automation = yield* automationOf(by, id, row);
          yield* notTaken(by, row);
          if (row !== undefined && isStale(row)) {
            return yield* refused(
              "stale",
              "The owner changed this automation since you began, so your proposal no longer fits it. Start over from it as it is now, then make your changes again.",
            );
          }
          const before = row?.graph ?? automation?.draft.graph ?? EMPTY_AUTOMATION_GRAPH;
          const next = yield* allChanges(before, changes);
          yield* requireMates(by, before, next);
          const json = yield* saved(next);
          yield* counted(by, "changes", CHANGES_PER_HOUR, changes.length - 1);
          // Empty until the bot renames it: the owner's own name, whatever it becomes, is not the
          // bot's to put back.
          const name = renamed(changes) ?? row?.name ?? "";
          const baseName =
            renamed(changes) === undefined ? (row?.baseName ?? null) : (automation?.name ?? null);
          const message = told(changes) ?? row?.message ?? null;
          const now = yield* nowIso;
          yield* sql`
            INSERT INTO automation_proposals (
              proposal_id, automation_id, bot_id, thread_id, name, base_name, graph_json, message,
              base_revision, base_version, created_at, updated_at
            ) VALUES (
              ${id}, ${automation === null ? null : id}, ${by.botId}, ${by.threadId}, ${name},
              ${baseName}, ${json}, ${message}, ${automation?.draft.revision ?? null},
              ${automation?.publishedVersion ?? null}, ${now}, ${now}
            )
            ON CONFLICT (proposal_id) DO UPDATE SET
              thread_id = excluded.thread_id, name = excluded.name,
              base_name = excluded.base_name, message = excluded.message,
              updated_at = excluded.updated_at,
              -- A try of what it was before says nothing of what it is now.
              last_try_json = CASE WHEN graph_json = excluded.graph_json THEN last_try_json END,
              tried_at = CASE WHEN graph_json = excluded.graph_json THEN tried_at END,
              graph_json = excluded.graph_json
          `;
        }),
      );
      yield* automations.touched;
      return yield* readIt(by, id);
    }),

    startOver: Effect.fn("AutomationProposals.startOver")(function* (by, id) {
      yield* requireOn;
      yield* counted(by, "changes", CHANGES_PER_HOUR);
      yield* transaction(
        Effect.gen(function* () {
          const row = yield* rowOf(id);
          yield* automationOf(by, id, row);
          yield* notTaken(by, row);
          if (row?.automation === null) {
            return yield* refused(
              "invalid",
              "This automation is only proposed: change its steps instead.",
            );
          }
          yield* sql`DELETE FROM automation_proposals WHERE proposal_id = ${id}`;
        }),
      );
      yield* automations.touched;
      return yield* readIt(by, id);
    }),

    tryIt: Effect.fn("AutomationProposals.tryIt")(function* (by, id, item) {
      const row = yield* rowOf(id);
      const automation = yield* automationOf(by, id, row);
      const own = row?.botId === by.botId ? row : undefined;
      const graph = own?.graph ?? automation?.draft.graph ?? EMPTY_AUTOMATION_GRAPH;
      yield* counted(by, "tries", TRIES_PER_HOUR);
      const tried = yield* runs.tryForBot({ graph, ...(item === undefined ? {} : { item }) });
      if (own !== undefined) {
        const { items: _choices, ...kept } = tried;
        const json = yield* encodeTry(kept).pipe(Effect.mapError(writeFailed));
        const now = yield* nowIso;
        const isKept = json.length <= AUTOMATION_LIMITS.graphBytes;
        // Changed while it was tried, the proposal is no longer what this try shows.
        yield* sql`
          UPDATE automation_proposals SET
            last_try_json = ${isKept ? json : null}, tried_at = ${isKept ? now : null},
            updated_at = ${now}
          WHERE proposal_id = ${id} AND graph_json = ${yield* saved(own.graph)}
        `.pipe(Effect.mapError(writeFailed));
        yield* automations.touched;
      }
      return tried;
    }),

    history: Effect.fn("AutomationProposals.history")(function* (by, id, before) {
      const unread = (cause: RunAppData.RunAppDataError) =>
        new AutomationStorageError({ operation: "read", cause });
      const reader = yield* runData.readerFor(by.threadId).pipe(Effect.mapError(unread));
      const page = yield* pages.page({ id, ...(before === undefined ? {} : { before }) });
      const withheld =
        reader === undefined
          ? new Map<string, string>()
          : yield* reader
              .withheld(
                page.entries.flatMap((entry) => (entry.kind === "run" ? [entry.runId] : [])),
              )
              .pipe(Effect.mapError(unread));
      // What a step was going to write comes from the item and the run: a bot is told why it
      // failed, not that.
      return {
        ...page,
        entries: page.entries.map((entry) => {
          if (entry.kind !== "run") return entry;
          const why = withheld.get(entry.runId);
          if (why !== undefined) return withoutData(entry, why);
          if (entry.failed?.failure === undefined) return entry;
          const { writes: _writes, ...failure } = entry.failed.failure;
          return { ...entry, failed: { ...entry.failed, failure } };
        }),
      };
    }),

    names: Effect.fn("AutomationProposals.names")(function* (by, project) {
      yield* requireOn;
      const { bots: all } = yield* bots.list.pipe(Effect.orElseSucceed(() => ({ bots: [] })));
      const isMate = yield* matesOf(by);
      if (project !== undefined) yield* counted(by, "lookups", LOOKUPS_PER_HOUR);
      const known =
        project === undefined
          ? { states: null, labels: null }
          : yield* automations.names({ project });
      return {
        ...(yield* secrets).json(known),
        bots: all.filter(({ id }) => isMate(id)).map(({ id, name }) => ({ id, name })),
      };
    }),

    pause: Effect.fn("AutomationProposals.pause")(function* (by, id) {
      yield* automations.findPublished({ id });
      yield* counted(by, "changes", CHANGES_PER_HOUR);
      return yield* runs.pauseForBot(id, { botId: by.botId, name: yield* nameOf(by.botId) });
    }),
  };
  /** Every method goes through this: what a bot reads of a refusal is masked as the rest is. */
  const masked =
    <Input extends ReadonlyArray<string | object | undefined>, A>(
      ask: (...input: Input) => Effect.Effect<A, ProposalError>,
    ) =>
    (...input: Input) =>
      Effect.catch(ask(...input), (error) =>
        Effect.flatMap(secrets, (mask) => Effect.fail(withheldIn(mask, error))),
      );
  return AutomationProposals.of({
    list: masked(service.list),
    read: masked(service.read),
    create: masked(service.create),
    change: masked(service.change),
    startOver: masked(service.startOver),
    tryIt: masked(service.tryIt),
    history: masked(service.history),
    names: masked(service.names),
    pause: masked(service.pause),
  });
});

export const layer = Layer.effect(AutomationProposals, make);
