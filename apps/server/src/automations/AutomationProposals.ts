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
  AutomationId,
  AutomationLink,
  AutomationName,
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
import { isWokenAlone, threadChain } from "../bots/threadChain.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as KnownSecrets from "../secrets/KnownSecrets.ts";
import * as ServerSettings from "../serverSettings.ts";
import { wholeText } from "../workflows/workflow.ts";
import * as AutomationHistory from "./AutomationHistory.ts";
import * as AutomationRuns from "./AutomationRuns.ts";
import * as Automations from "./Automations.ts";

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
}

export interface ListedAutomation extends Pick<AutomationSummary, "id" | "name" | "enabled"> {
  /** The types of what starts it and of its steps, as it runs. */
  readonly trigger: string | null;
  readonly steps: ReadonlyArray<string>;
  readonly isNew: boolean;
  readonly lastRun: { readonly status: string; readonly startedAt: string } | null;
  readonly proposedBy: BotId | null;
}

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
    /** A proposal for a new automation, empty. */
    readonly create: (by: Proposer, name: string) => Effect.Effect<ReadAutomation, ProposalError>;
    /** Changes the bot's proposal; its first change starts one from the owner's draft. */
    readonly change: (
      by: Proposer,
      id: AutomationId,
      change: ProposalChange,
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
      id: AutomationId,
      before?: string,
    ) => Effect.Effect<AutomationHistoryResult, ProposalError>;
    /** Pauses it as its owner would. False when it was paused already. */
    readonly pause: (by: Proposer, id: AutomationId) => Effect.Effect<boolean, ProposalError>;
  }
>()("yunoo/automations/AutomationProposals") {}

/** Changes a bot may ask for in an hour, a pause included: a large automation takes about fifty. */
export const CHANGES_PER_HOUR = 200;
/** Tries a bot may make in an hour: each reads the owner's services. */
export const TRIES_PER_HOUR = 20;
/** New automations one bot may have waiting for the owner. */
export const NEW_AT_MOST = 20;
/** A proposal nobody touched for this long is dropped. */
const KEPT_FOR = Duration.days(30);
/** What a bot may tell the owner of a proposal. */
const MESSAGE_AT_MOST = 2_000;

const GraphJson = Schema.fromJsonString(AutomationGraph);
const encodeGraph = Schema.encodeEffect(GraphJson);
const TryJson = Schema.fromJsonString(AutomationTryResult);
const encodeTry = Schema.encodeEffect(TryJson);
const Row = Schema.Struct({
  id: AutomationId,
  automation: Schema.NullOr(AutomationId),
  botId: BotId,
  threadId: ThreadId,
  name: Schema.String,
  graph: GraphJson,
  message: Schema.NullOr(Schema.String),
  baseRevision: Schema.NullOr(Schema.Number),
  baseVersion: Schema.NullOr(Schema.Number),
  lastTry: Schema.NullOr(TryJson),
  triedAt: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
type Row = typeof Row.Type;
const decodeRows = Schema.decodeUnknownEffect(Schema.Array(Row));
const encodeStep = Schema.encodeEffect(AutomationStep);
const decodeStep = Schema.decodeUnknownEffect(AutomationStep);
const encodeStart = Schema.encodeEffect(Schema.NullOr(AutomationTrigger));
const decodeStart = Schema.decodeUnknownEffect(AutomationTrigger);
const asFields = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Json));
const isName = Schema.is(AutomationName);

const readFailed = (cause: SqlError.SqlError | Schema.SchemaError) =>
  new AutomationStorageError({ operation: "read", cause });
const writeFailed = (cause: SqlError.SqlError | Schema.SchemaError) =>
  new AutomationStorageError({ operation: "write", cause });

const refused = (code: AutomationProposalError["code"], problem: string) =>
  new AutomationProposalError({ code, problem });
const invalid = (error: Schema.SchemaError) => refused("invalid", error.message);

/**
 * The bot of `threadId`, unless a workflow's run or a scheduled task set it to work, or did so for
 * a thread it came from or was asked by: such a bot reads what others wrote, and could change what
 * starts it. A thread one of them opened stays refused if a run did; one they woke is taken again
 * once a person writes there.
 */
export const proposerOf = Effect.fn("AutomationProposals.proposerOf")(function* (
  threadId: ThreadId,
) {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const own = yield* threads.getThreadShell(threadId);
  if (own?.botId === undefined) {
    return yield* refused("denied", "Only a bot's own task works on automations.");
  }
  const chain = yield* threadChain(own, { copies: true });
  if (chain.lost || chain.isSenderGone) {
    return yield* refused(
      "denied",
      "What started this task can no longer be found, so it does not work on automations.",
    );
  }
  if (chain.threads.some((thread) => thread.workflowRun !== undefined)) {
    return yield* refused(
      "denied",
      "An automation or a workflow started this work, so it does not work on automations. Tell the owner what you would change.",
    );
  }
  for (const { id } of chain.threads) {
    // What opened a thread counts as it was then: a person who writes there later did not ask.
    const opened = chain.threads
      .filter((thread) => thread.spawnedBy?.threadId === id || thread.lineage.parentThreadId === id)
      .map((thread) => DateTime.formatIso(thread.createdAt));
    for (const until of [undefined, ...opened]) {
      if (yield* isWokenAlone(id, until).pipe(Effect.mapError(readFailed))) {
        return yield* refused(
          "denied",
          "A scheduled task or a workflow asked for this work, not the owner, so it does not work on automations. Tell the owner what you would change.",
        );
      }
    }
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

/** `graph` with one change made to it. */
const changed = Effect.fnUntraced(function* (graph: AutomationGraph, change: ProposalChange) {
  switch (change.type) {
    case "setStart": {
      const before = Option.getOrElse(asFields(yield* encodeStart(graph.trigger)), () => ({}));
      const trigger = yield* decodeStart(merged(keptFor(before, change.start), change.start));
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
      const step = yield* decodeStep(merged(keptFor(before, change.step, title), change.step));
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
        return yield* refused("invalid", `There is no step "${change.step}".`);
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
        return yield* refused(
          "invalid",
          `No link goes from "${change.link.from}" to "${change.link.to}"${change.link.branch === undefined ? "" : ` on "${change.link.branch}"`}.`,
        );
      }
      return { ...graph, links: graph.links.filter((each) => !isIt(each)) };
    }
    case "rename":
    case "say":
      return graph;
  }
});

/** What a change writes, for a mark that stands for a secret never to be saved over it. */
const writtenBy = (change: ProposalChange) =>
  change.type === "setStep"
    ? JSON.stringify(change.step)
    : change.type === "setStart"
      ? JSON.stringify(change.start)
      : change.type === "rename"
        ? change.name
        : change.type === "say"
          ? change.message
          : "";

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
    case "AutomationPausedError":
      return error;
  }
};

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;
  const automations = yield* Automations.Automations;
  const runs = yield* AutomationRuns.AutomationRuns;
  const pages = yield* AutomationHistory.AutomationHistory;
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
  /** Counts one more of `what` for this bot, or refuses it past `most` in the last hour. */
  const counted = Effect.fnUntraced(function* (
    { botId }: Proposer,
    what: "changes" | "tries",
    most: number,
  ) {
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    const key = `${what} ${botId}`;
    const recent = (asked.get(key) ?? []).filter(
      (at) => at > now - Duration.toMillis(Duration.hours(1)),
    );
    const [first] = recent;
    if (recent.length >= most && first !== undefined) {
      const minutes = Math.ceil(
        Duration.toMinutes(Duration.millis(first + Duration.toMillis(Duration.hours(1)) - now)),
      );
      return yield* refused(
        "tooMany",
        `You made ${most} ${what} in the last hour, the most a bot may. Go on in ${minutes} minutes.`,
      );
    }
    asked.set(key, [...recent, now]);
  });

  const nameOf = (botId: BotId) =>
    bots.get(botId).pipe(
      Effect.map((bot) => bot.name),
      Effect.orElseSucceed(() => "Another bot"),
    );

  const rowOf = (id: AutomationId) =>
    sql`
      SELECT proposal_id AS "id", automation_id AS "automation", bot_id AS "botId",
        thread_id AS "threadId", name, graph_json AS "graph", message,
        base_revision AS "baseRevision", base_version AS "baseVersion",
        last_try_json AS "lastTry", tried_at AS "triedAt",
        created_at AS "createdAt", updated_at AS "updatedAt"
      FROM automation_proposals WHERE proposal_id = ${id}
    `.pipe(
      Effect.flatMap(decodeRows),
      Effect.map(([row]) => row),
      Effect.mapError(readFailed),
    );

  /** The automation, or null for one that is only proposed by this bot. */
  const automationOf = (by: Proposer, id: AutomationId, row: Row | undefined) =>
    row === undefined || row.automation !== null
      ? automations.find({ id })
      : row.botId === by.botId
        ? Effect.as(requireOn, null)
        : Effect.fail(new AutomationNotFoundError({ id }));

  const isStale = (row: Row, automation: Automation | null) =>
    automation !== null &&
    (row.baseRevision !== automation.draft.revision ||
      row.baseVersion !== automation.publishedVersion);

  const shown = Effect.fnUntraced(function* (
    by: Proposer,
    id: AutomationId,
    row: Row | undefined,
    automation: Automation | null,
  ) {
    const own = row?.botId === by.botId ? row : undefined;
    const mask = yield* secrets;
    const graph = own?.graph ?? automation?.draft.graph ?? EMPTY_AUTOMATION_GRAPH;
    const published = automation?.published ?? null;
    const thread =
      own === undefined
        ? null
        : yield* threads
            .getThreadShell(own.threadId)
            .pipe(Effect.orElseSucceed(() => ({ deletedAt: null })));
    return {
      id,
      name: mask.text(own?.name ?? automation?.name ?? ""),
      isNew: automation === null,
      enabled: automation?.enabled ?? false,
      graph: KnownSecrets.maskedGraph(mask, graph),
      problems: automationProblems(graph, { publishing: true }).map((problem) =>
        mask.json(problem),
      ),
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
              isStale: isStale(own, automation),
              lastTry:
                own.lastTry === null || own.triedAt === null
                  ? null
                  : { at: own.triedAt, result: AutomationRuns.maskedTry(mask, own.lastTry) },
              updatedAt: own.updatedAt,
            },
      takenBy: row === undefined || own !== undefined ? null : yield* nameOf(row.botId),
    } satisfies ReadAutomation;
  });

  const readIt = Effect.fnUntraced(function* (by: Proposer, id: AutomationId) {
    const row = yield* rowOf(id);
    return yield* shown(by, id, row, yield* automationOf(by, id, row));
  });

  const notTaken = Effect.fnUntraced(function* (by: Proposer, row: Row | undefined) {
    if (row === undefined || row.botId === by.botId) return;
    return yield* refused(
      "taken",
      `${yield* nameOf(row.botId)} already prepares a change to this automation. Tell the owner, who applies or refuses it first.`,
    );
  });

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
    yield* sql`DELETE FROM automation_proposals WHERE updated_at < ${since}`;
  }).pipe(Effect.catchCause((cause) => Effect.logWarning("Old proposals were not dropped", cause)));
  yield* forgetOld.pipe(Effect.repeat(Schedule.spaced("1 day")), Effect.forkScoped);

  const service: AutomationProposals["Service"] = {
    list: Effect.fn("AutomationProposals.list")(function* (by) {
      const { automations: listed } = yield* automations.list;
      const proposals = yield* sql<{
        readonly id: AutomationId;
        readonly automation: AutomationId | null;
        readonly botId: BotId;
        readonly name: string;
      }>`
        SELECT proposal_id AS "id", automation_id AS "automation", bot_id AS "botId", name
        FROM automation_proposals ORDER BY created_at, proposal_id
      `.pipe(Effect.mapError(readFailed));
      const mask = yield* secrets;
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
          proposedBy: proposals.find((each) => each.automation === id)?.botId ?? null,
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

    read: Effect.fn("AutomationProposals.read")(readIt),

    create: Effect.fn("AutomationProposals.create")(function* (by, given) {
      yield* requireOn;
      const name = given.trim();
      if (!isName(name)) {
        return yield* refused("invalid", `A name has 1 to ${AUTOMATION_LIMITS.name} characters.`);
      }
      yield* counted(by, "changes", CHANGES_PER_HOUR);
      const id = AutomationId.make(yield* random.uuidV4());
      const now = yield* nowIso;
      const graph = yield* saved(EMPTY_AUTOMATION_GRAPH);
      yield* transaction(
        Effect.gen(function* () {
          const waiting = yield* sql`
            SELECT 1 FROM automation_proposals
            WHERE bot_id = ${by.botId} AND automation_id IS NULL
          `;
          if (waiting.length >= NEW_AT_MOST) {
            return yield* refused(
              "tooMany",
              `${NEW_AT_MOST} new automations you prepared already wait for the owner.`,
            );
          }
          yield* sql`
            INSERT INTO automation_proposals (
              proposal_id, bot_id, thread_id, name, graph_json, created_at, updated_at
            ) VALUES (${id}, ${by.botId}, ${by.threadId}, ${name}, ${graph}, ${now}, ${now})
          `;
        }),
      );
      return yield* readIt(by, id);
    }),

    change: Effect.fn("AutomationProposals.change")(function* (by, id, change) {
      yield* requireOn;
      if (writtenBy(change).includes(WITHHELD)) {
        return yield* refused(
          "withheld",
          `"${WITHHELD}" stands for a secret you cannot read. Leave that field out to keep it as it is, or write it without the secret.`,
        );
      }
      if (change.type === "rename" && !isName(change.name.trim())) {
        return yield* refused("invalid", `A name has 1 to ${AUTOMATION_LIMITS.name} characters.`);
      }
      if (change.type === "say" && change.message.length > MESSAGE_AT_MOST) {
        return yield* refused(
          "tooLong",
          `A message to the owner has ${MESSAGE_AT_MOST} characters at most.`,
        );
      }
      yield* counted(by, "changes", CHANGES_PER_HOUR);
      yield* transaction(
        Effect.gen(function* () {
          const row = yield* rowOf(id);
          const automation = yield* automationOf(by, id, row);
          yield* notTaken(by, row);
          if (row !== undefined && isStale(row, automation)) {
            return yield* refused(
              "stale",
              "The owner changed this automation since you began, so your proposal no longer fits it. Start over from it as it is now, then make your changes again.",
            );
          }
          const before = row?.graph ?? automation?.draft.graph ?? EMPTY_AUTOMATION_GRAPH;
          const graph = yield* changed(before, change).pipe(
            Effect.catchTags({ SchemaError: (error) => Effect.fail(invalid(error)) }),
          );
          const problems = automationProblems(graph, { publishing: false });
          if (problems.length > 0) return yield* new AutomationGraphError({ problems });
          const json = yield* saved(graph);
          const name =
            change.type === "rename" ? change.name.trim() : (row?.name ?? automation?.name ?? "");
          const message = change.type === "say" ? change.message : (row?.message ?? null);
          const now = yield* nowIso;
          yield* sql`
            INSERT INTO automation_proposals (
              proposal_id, automation_id, bot_id, thread_id, name, graph_json, message,
              base_revision, base_version, created_at, updated_at
            ) VALUES (
              ${id}, ${automation === null ? null : id}, ${by.botId}, ${by.threadId}, ${name},
              ${json}, ${message}, ${automation?.draft.revision ?? null},
              ${automation?.publishedVersion ?? null}, ${now}, ${now}
            )
            ON CONFLICT (proposal_id) DO UPDATE SET
              thread_id = excluded.thread_id, name = excluded.name,
              message = excluded.message, updated_at = excluded.updated_at,
              -- A try of what it was before says nothing of what it is now.
              last_try_json = CASE WHEN graph_json = excluded.graph_json THEN last_try_json END,
              tried_at = CASE WHEN graph_json = excluded.graph_json THEN tried_at END,
              graph_json = excluded.graph_json
          `;
        }),
      );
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
      }
      return tried;
    }),

    history: Effect.fn("AutomationProposals.history")(function* (id, before) {
      const page = yield* pages.page({ id, ...(before === undefined ? {} : { before }) });
      // What a step was going to write comes from the item and the run: a bot is told why it
      // failed, not that.
      return {
        ...page,
        entries: page.entries.map((entry) => {
          if (entry.kind !== "run" || entry.failed?.failure === undefined) return entry;
          const { writes: _writes, ...failure } = entry.failed.failure;
          return { ...entry, failed: { ...entry.failed, failure } };
        }),
      };
    }),

    pause: Effect.fn("AutomationProposals.pause")(function* (by, id) {
      yield* automations.find({ id });
      yield* counted(by, "changes", CHANGES_PER_HOUR);
      return yield* runs.pauseForBot(id, yield* nameOf(by.botId));
    }),
  };
  /** Every method goes through this: what a bot reads of a refusal is masked as the rest is. */
  const told =
    <Input extends ReadonlyArray<string | object | undefined>, A>(
      ask: (...input: Input) => Effect.Effect<A, ProposalError>,
    ) =>
    (...input: Input) =>
      Effect.catch(ask(...input), (error) =>
        Effect.flatMap(secrets, (mask) => Effect.fail(withheldIn(mask, error))),
      );
  return AutomationProposals.of({
    list: told(service.list),
    read: told(service.read),
    create: told(service.create),
    change: told(service.change),
    startOver: told(service.startOver),
    tryIt: told(service.tryIt),
    history: told(service.history),
    pause: told(service.pause),
  });
});

export const layer = Layer.effect(AutomationProposals, make);

/** Drops what a bot prepared, once that bot is deleted. */
export const forgetBot = Effect.fn("AutomationProposals.forgetBot")(function* (botId: BotId) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`DELETE FROM automation_proposals WHERE bot_id = ${botId}`;
}, Effect.mapError(writeFailed));
