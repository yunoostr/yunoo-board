// Workflows in the running server: every file in one folder defines some, and the folder can
// change while the server runs. A file that loads replaces what it defined before; one that does
// not keeps its last good version running. With no definitions there is no engine, unless runs
// from before are kept: then one with nothing registered serves their history.
import * as NodeAsyncHooks from "node:async_hooks";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- the CommonJS cache is cleared in the same tick as the import.
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeURL from "node:url";

import type {
  AutomationStorageError,
  WorkflowDefinitionChangeResult,
  WorkflowDefinitionFiles,
  WorkflowDefinitionProblem,
  WorkflowSummary,
} from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as KnownSecrets from "../secrets/KnownSecrets.ts";
import { ServerStop } from "../serverStop.ts";
import * as ServerSettings from "../serverSettings.ts";
import { watchDirectoryPath } from "../watchDirectoryReplacements.ts";
import {
  engineTag,
  parked,
  wholeText,
  type UnmadeVersion,
  unsound,
  type WorkflowDefinition,
} from "./workflow.ts";
import type * as WorkflowEngine from "./WorkflowEngine.ts";
import * as WorkflowAgentThreads from "./WorkflowAgentThreads.ts";
import * as WorkflowForge from "./WorkflowForge.ts";
import * as Workflows from "./Workflows.ts";
import * as WorkflowFilesConsent from "./WorkflowFilesConsent.ts";
import { DEFINITION_FILE, definitionTarget } from "./definitionTarget.ts";
import { isOutageCause } from "./storageWait.ts";
import * as WorkflowStore from "./WorkflowStore.ts";
import * as AutomationInbox from "../automations/AutomationInbox.ts";
import * as AutomationTasks from "../automations/AutomationTasks.ts";
import * as Automations from "../automations/Automations.ts";
import { automationDefinition, closesRequests } from "../automations/automationWorkflow.ts";

// An editor saves in several writes, and a save from here is followed by its own file event.
const RELOAD_SETTLE = "300 millis";
// How long a reload waits for the starts under way on the engine it replaces.
const STARTS_SETTLE = "5 seconds";
// How long after the engine went a start still waits for the next: services that call give up
// after ten seconds.
const START_WAIT = Duration.seconds(8);
// How often a change held back by unfinished runs is tried again, so it goes in once they end.
// Runs left without their version, and versions set aside, are looked at as often.
const HELD_RETRY = "15 seconds";
// How long after an engine did not start it is tried again: twice as long each time, up to the
// most.
const BOOT_RETRY = Duration.seconds(15);
const BOOT_RETRY_AT_MOST = Duration.minutes(5);
// While what ran before runs on, each try stops it for a moment: past this many, none is made
// until something changes. With nothing running there is nothing to stop, and tries go on.
const BOOT_TRIES = 6;
// A folder that could not be listed is looked at again, since no file event may follow.
const LIST_RETRY = "30 seconds";
// A leading dot is how a file is kept out: a draft being checked, an editor's swap file.
// One name in the folder, never a path: the name is also the key a save and a removal go by.
const NAMING =
  "Name the file with letters, digits, dashes, underscores and dots, ending in .ts: for example release.ts.";

export class WorkflowDefinitionsLoadError extends Schema.TaggedError<WorkflowDefinitionsLoadError>()(
  "WorkflowDefinitionsLoadError",
  { module: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `Could not load workflow definitions from ${this.module}.`;
  }
}

/** What does not run now though it should. */
export interface WorkflowHealth {
  /** No engine could start: nothing runs, and it is tried again. */
  readonly stopped: boolean;
  /** The versions beside the files that no engine can take, by engine tag. */
  readonly aside: ReadonlyMap<string, "unreadable" | "broken">;
  /** The definitions beside the files could not be read, and are read again in a moment. */
  readonly unread: boolean;
}
const HEALTHY: WorkflowHealth = { stopped: false, aside: new Map(), unread: false };

/** The definition files of this server, for a person to read and change. */
export class WorkflowDefinitions extends Context.Service<
  WorkflowDefinitions,
  {
    /** The files as they are on disk now, with what is wrong with them. */
    readonly read: Effect.Effect<WorkflowDefinitionFiles>;
    /**
     * Verify `source` as the file `name`, and when nothing is wrong write it and run it from now
     * on. A file that was written can still fail to run, and then says why. With `from`, the text
     * it was written over, a file that holds another one by now is left as it is.
     */
    readonly save: (
      name: string,
      source: string,
      from?: string,
    ) => Effect.Effect<WorkflowDefinitionChangeResult>;
    /** Take a file away, unless runs still need what it defines. */
    readonly remove: (name: string) => Effect.Effect<WorkflowDefinitionChangeResult>;
    /** Never waits for an engine that is starting: nothing is known to be wrong yet. */
    readonly health: Effect.Effect<WorkflowHealth>;
  }
>()("yunoo/workflows/WorkflowRuntime/WorkflowDefinitions") {}

const isDefinition = (value: unknown): value is WorkflowDefinition =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as WorkflowDefinition).name === "string" &&
  typeof (value as WorkflowDefinition).version === "number" &&
  typeof (value as WorkflowDefinition).body === "function" &&
  // The engine walks these at start, and a file can export an object that only looks like one.
  Array.isArray((value as WorkflowDefinition).triggers) &&
  Array.isArray((value as WorkflowDefinition).resumeAfter) &&
  typeof (value as WorkflowDefinition).asks === "object" &&
  (value as WorkflowDefinition).asks !== null;

// The API is handed to a file as globals, which the whole process shares, so files load one at
// a time. A load that was given up on still runs, so `yunoo.workflow` registers with the load whose
// code calls it, and with none once that load is over.
const loading = Semaphore.makeUnsafe(1);
// A file whose top-level code never settles would otherwise hold every later load. Real time,
// since importing a module is.
const LOAD_DEADLINE_MS = 20_000;

interface Evaluation {
  readonly registered: Array<unknown>;
  open: boolean;
}
const evaluating = new NodeAsyncHooks.AsyncLocalStorage<Evaluation>();
// Counts loads across runtimes: one started again would otherwise get back the modules of the last.
let loads = 0;
const required = NodeModule.createRequire(import.meta.url);

// A load's `?n` reaches only the file itself, so a file it imports would keep its first version.
// Packages keep theirs: they do not change while the server runs.
let reloadingImports: NodeModule.ModuleHooks | undefined;
/** The local files each load imported or failed to find, by its `?n`, so a rescan sees a helper change. */
const importsOf = new Map<string, Set<string>>();
const reloadImports = () => {
  reloadingImports ??= NodeModule.registerHooks({
    resolve(specifier, context, next) {
      const load = context.parentURL?.startsWith("file:")
        ? /\?\d+$/.exec(context.parentURL)?.[0]
        : undefined;
      let resolved: ReturnType<typeof next>;
      try {
        resolved = next(specifier, context);
      } catch (error) {
        // A local file not created yet: kept with the rest, so creating it reaches the rescan.
        if (load !== undefined && /^\.{0,2}\//.test(specifier)) {
          importsOf.get(load)?.add(NodeURL.fileURLToPath(new URL(specifier, context.parentURL)));
        }
        throw error;
      }
      if (
        load === undefined ||
        !resolved.url.startsWith("file:") ||
        resolved.url.includes("?") ||
        resolved.url.includes("/node_modules/")
      ) {
        return resolved;
      }
      importsOf.get(load)?.add(NodeURL.fileURLToPath(resolved.url));
      return { ...resolved, url: resolved.url + load };
    },
  });
};

/** A file with no `import` or `export` loads as CommonJS, which Node keeps by path, not address. */
const forget = (file: string) => {
  delete required.cache[file];
  try {
    delete required.cache[NodeFS.realpathSync(file)];
  } catch {
    // Gone already, so nothing can be kept under its real path either.
  }
};

const within = <A>(work: Promise<A>, ms: number): Promise<A | undefined> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((resolve) => {
    // @effect-diagnostics-next-line globalTimers:off -- an import runs on real time, not a test clock.
    timer = setTimeout(resolve, ms, undefined);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
};

const evaluate = async (url: string, evaluation: Evaluation): Promise<ReadonlyArray<unknown>> => {
  const api = await import("./api.ts");
  const { Duration, Effect: effect, Option: option, Schedule, Schema: schema, ...yunoo } = api;
  const workflow = ((...input: Parameters<typeof api.workflow>) => {
    const current = evaluating.getStore();
    if (current === undefined || !current.open) {
      throw new Error(
        "yunoo.workflow was called after its file finished loading. Call it at the top of the file.",
      );
    }
    const definition = api.workflow(...input);
    current.registered.push(definition);
    return definition;
  }) as typeof api.workflow;
  const workflows = { ...yunoo, workflow };
  Object.assign(globalThis, {
    yunoo: workflows,
    Effect: effect,
    Schema: schema,
    Option: option,
    Duration,
    Schedule,
  });
  const loaded = (await evaluating.run(evaluation, () => import(url))) as {
    readonly default?: unknown;
    "module.exports"?: unknown;
  };
  // A file with no `import` or `export` loads as CommonJS, whose default is its `module.exports`:
  // an empty object unless the file set one, which says nothing about what it defines.
  const commonJs = "module.exports" in loaded;
  const exported =
    commonJs &&
    typeof loaded.default === "object" &&
    loaded.default !== null &&
    !Array.isArray(loaded.default) &&
    Object.keys(loaded.default).length === 0
      ? undefined
      : loaded.default;
  // One workflow exported by itself is as good as a list of one.
  const listed =
    exported === undefined
      ? []
      : Array.isArray(exported)
        ? exported
        : isDefinition(exported)
          ? [exported]
          : undefined;
  if (listed === undefined) {
    throw new Error(
      "The default export is not a workflow or a list of them. Call yunoo.workflow(…), or export what it returned.",
    );
  }
  return [...new Set([...evaluation.registered, ...listed])];
};

/**
 * The workflows a file defines: every `yunoo.workflow(…)` it calls, and any list it exports.
 * `load` tells one loading of a file from the next: Node keeps a module by its address, so the
 * same address would give back the file as it was the first time. `imports` collects the local
 * files it imported, including ones it could not find.
 */
export const loadDefinitions = Effect.fn("WorkflowRuntime.loadDefinitions")(function* (
  module: string,
  load = 0,
  imports = new Set<string>(),
  deadlineMs = LOAD_DEADLINE_MS,
) {
  const path = yield* Path.Path;
  const file = path.resolve(module);
  const url = NodeURL.pathToFileURL(file).href + (load === 0 ? "" : `?${load}`);
  const definitions = yield* Effect.tryPromise({
    try: () => {
      const evaluation: Evaluation = { registered: [], open: true };
      forget(file);
      reloadImports();
      importsOf.set(`?${load}`, imports);
      return within(evaluate(url, evaluation), deadlineMs).finally(() => {
        evaluation.open = false;
        importsOf.delete(`?${load}`);
        forget(file);
      });
    },
    catch: (cause) => new WorkflowDefinitionsLoadError({ module, cause }),
  }).pipe(loading.withPermits(1));
  if (definitions === undefined) {
    return yield* new WorkflowDefinitionsLoadError({
      module,
      cause: `It did not finish loading within ${deadlineMs / 1000} seconds. Something at the top of the file waits for good.`,
    });
  }
  if (!definitions.every(isDefinition)) {
    return yield* new WorkflowDefinitionsLoadError({
      module,
      cause: "Something it exports is not a workflow. Export only what `yunoo.workflow` returned.",
    });
  }
  return definitions;
});

/** What a load error says, with the line of `file` it points at when it names one. */
const loadProblem = (
  error: WorkflowDefinitionsLoadError,
  loadedFrom: string,
  file: string,
): WorkflowDefinitionProblem => {
  const cause = error.cause;
  const stack = cause instanceof Error ? (cause.stack ?? "") : "";
  const name = loadedFrom.split(/[\\/]/).at(-1) ?? loadedFrom;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Node names the place as `file:///…/name.ts:12` or `…/name.ts:12:5`, with a `?n` when reloaded.
  const match = new RegExp(`(?:^|[\\\\/])${escaped}(?:\\?\\d+)?:(\\d+)`).exec(stack);
  const line = match === null ? undefined : Number(match[1]);
  return { message: wholeText(cause), file, ...(line === undefined ? {} : { line }) };
};

/**
 * What is wrong between files that each loaded, given the runs that have not ended, with the
 * files that could each be the cause.
 */
const definitionProblems = (
  files: ReadonlyArray<{
    readonly name: string;
    readonly definitions: ReadonlyArray<WorkflowDefinition>;
  }>,
  unfinished: ReadonlyArray<{ readonly workflow: string; readonly version: number }>,
  before: ReadonlyMap<string, ReadonlyArray<WorkflowDefinition>> = new Map(),
): ReadonlyArray<{
  readonly problem: WorkflowDefinitionProblem;
  readonly files: ReadonlyArray<string>;
  readonly clash: boolean;
}> => {
  const where = new Map<string, Array<string>>();
  for (const file of files) {
    for (const definition of file.definitions) {
      where.set(engineTag(definition), [...(where.get(engineTag(definition)) ?? []), file.name]);
    }
  }
  const waiting = new Map<string, NonNullable<WorkflowDefinitionProblem["neededBy"]>>();
  for (const { workflow, version } of unfinished) {
    const tag = engineTag({ name: workflow, version });
    const runs = (waiting.get(tag)?.runs ?? 0) + 1;
    if (!where.has(tag)) waiting.set(tag, { workflow, version, runs });
  }
  return [
    ...[...where]
      .filter(([, names]) => names.length > 1)
      .map(([tag, names]) => ({
        problem: {
          message: `${tag} is defined twice, in ${[...new Set(names)].join(" and ")}. A workflow's name and version name one body.`,
        },
        files: [...new Set(names)],
        clash: true,
      })),
    ...[...waiting].map(([tag, neededBy]) => ({
      problem: {
        neededBy,
        message: `${tag} is no longer defined, and ${neededBy.runs} of its runs ${neededBy.runs === 1 ? "has" : "have"} not ended. Keep that version until they end, or cancel them first.`,
      },
      files: [...before]
        .filter(([, definitions]) =>
          definitions.some((definition) => engineTag(definition) === tag),
        )
        .map(([name]) => name),
      clash: false,
    })),
  ];
};

/** A version that could not be made into a definition, and why. */
export interface UnsoundDefinition extends UnmadeVersion {
  readonly problem: string;
  /** What it is made from cannot be read, whatever this server would make of it. */
  readonly unreadable?: boolean;
}

const STOPPED = "Workflows are stopped for now. Yunoo tries to start them again by itself.";
const refuseStopped = Effect.fn("WorkflowRuntime.stopped")(function* () {
  return yield* new Workflows.WorkflowInputError({ problem: STOPPED });
});
/**
 * The service while no engine could start. Runs are stored and go on once one does: nothing reads
 * as gone, and a start can be made again later.
 */
const stopped = Workflows.Workflows.of({
  ...Workflows.off,
  start: Effect.fn("Workflows.start")(function* (workflow, _input, { version }) {
    return yield* new Workflows.WorkflowNotRegisteredError({
      workflow,
      ...(version === undefined ? {} : { version }),
    });
  }),
  signal: refuseStopped,
  answer: refuseStopped,
  resume: refuseStopped,
  cancel: refuseStopped,
  sayStopped: refuseStopped,
  cancelQueued: refuseStopped,
  withdraw: refuseStopped,
  get: refuseStopped,
  list: refuseStopped,
  about: refuseStopped,
  history: refuseStopped,
  questions: refuseStopped(),
  pausedForPerson: refuseStopped(),
  hooks: refuseStopped(),
  deliver: Effect.fn("Workflows.deliver")(function* ({ hookId }) {
    return yield* new Workflows.WorkflowNotRegisteredError({ workflow: hookId });
  }),
  stored: refuseStopped,
  storeSet: refuseStopped,
  storeDelete: refuseStopped,
});

/** Definitions that do not come from files, such as automations, and whether files load at all. */
export interface MoreDefinitions {
  /** False leaves the folder alone: no file loads, and none is watched. */
  readonly files: boolean;
  /**
   * What runs beside the files' definitions. When it fails, those it gave last run on and it is
   * asked again. One that is not sound keeps none of the others out. `runs` gives all that runs by
   * then, for a run that starts one: it can be under way as the files change.
   */
  readonly definitions: (
    runs: () => ReadonlyArray<WorkflowDefinition>,
  ) => Effect.Effect<ReadonlyArray<WorkflowDefinition | UnsoundDefinition>, AutomationStorageError>;
  /** The workflows `definitions` gives, whose runs no file is asked to keep. */
  readonly owns: (workflow: string) => boolean;
  /** Says `definitions` may give something else now. */
  readonly changes: Stream.Stream<void>;
}

const FILES_ONLY: MoreDefinitions = {
  files: true,
  definitions: () => Effect.succeed([]),
  owns: () => false,
  changes: Stream.empty,
};

type Stop = typeof ServerStop.Service;

/**
 * What `ready` gives, for a start: past START_WAIT since `gone`, or once a server that stops takes
 * nothing more in, it is turned down instead.
 */
const readySoon = <A>(ready: Deferred.Deferred<A>, gone: number, stop: Stop) =>
  Effect.flatMap(Clock.currentTimeMillis, (now) =>
    Deferred.isDoneUnsafe(ready)
      ? Deferred.await(ready)
      : Deferred.await(ready).pipe(
          Effect.raceFirst(Effect.andThen(stop.shut, startingAgain)),
          Effect.timeoutOrElse({
            duration: Math.max(0, gone + Duration.toMillis(START_WAIT) - now),
            orElse: () => startingAgain,
          }),
        ),
  );
const startingAgain = Effect.fail(
  new Workflows.WorkflowInputError({
    problem: "The workflow engine is still starting again. Try again in a moment.",
  }),
);

/**
 * The engine a delivery goes to, unless the server stops and takes nothing more in. Until it has
 * one nothing is stored, so a sender that hangs up ends the wait, even in a request that is not
 * interrupted: sent again, the delivery would start a second run.
 */
const takenIn = <A>(engine: Effect.Effect<A>, stop: Stop) => {
  const turnedAway = Effect.fail(new Workflows.WorkflowsStoppingError());
  return Effect.flatMap(stop.isShut, (shut) =>
    shut ? turnedAway : Effect.raceFirst(engine, Effect.andThen(stop.shut, turnedAway)),
  ).pipe(Effect.interruptible);
};

/**
 * `engine` gives the layer that runs a set of definitions. It is asked for only once there is
 * something to run or `kept` says there are runs to read, since the engine's modules are not worth
 * loading for nothing. `where` is the folder of definition files, or one file.
 */
export const make = Effect.fn("WorkflowRuntime.make")(function* <E, R>(
  engine: Effect.Effect<
    (definitions: ReadonlyArray<WorkflowDefinition>) => Layer.Layer<Workflows.Workflows, E, R>
  >,
  where: string,
  kept: Effect.Effect<boolean>,
  more: MoreDefinitions = FILES_ONLY,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const target = path.resolve(where);
  const single = DEFINITION_FILE.test(path.basename(target));
  const directory = single ? path.dirname(target) : target;
  if (more.files) yield* Effect.ignore(fileSystem.makeDirectory(directory, { recursive: true }));
  const stop = yield* ServerStop;
  const outer = yield* Scope.Scope;
  const services = yield* Effect.context<R | Path.Path>();

  // One reload at a time, and callers during one wait for the engine that comes out of it.
  const lock = yield* Semaphore.make(1);
  let ready = Deferred.makeUnsafe<Workflows.Workflows["Service"]>();
  /** When the engine before `ready` was given up. */
  let gone = 0;
  /** The starts on the engine of `ready`: under way, or waiting for it to be up. */
  let starting = new Set<Deferred.Deferred<void>>();
  let engineScope: Scope.Closeable | undefined;
  /** The engine of `ready`, when it can go over to other definitions without stopping. */
  let live: Workflows.LiveVersions["Service"] | undefined;
  let running: ReadonlyArray<WorkflowDefinition> = [];
  /** What runs can start: known before the engine is up, as a run can go on while it comes up. */
  let startable: ReadonlyArray<WorkflowDefinition> = [];
  /** What the last engine that took what was asked of it ran. */
  let lastRan: ReadonlyArray<WorkflowDefinition> = [];
  let imported = false;
  /** Each file and its local imports as last looked at, so one that did not change is not loaded again. */
  const seen = new Map<string, string>();
  /** The local files each file imported when it last loaded. */
  const helpers = new Map<string, ReadonlyArray<string>>();
  const snapshot = (source: string, files: ReadonlyArray<string>) =>
    Effect.map(
      Effect.forEach(files, (file) =>
        fileSystem.readFileString(file).pipe(Effect.option, Effect.map(Option.getOrNull)),
      ),
      (contents) => JSON.stringify([source, ...files.map((file, at) => [file, contents[at]])]),
    );
  /** The last version of each file that loaded, which runs while a newer one does not. */
  const good = new Map<string, ReadonlyArray<WorkflowDefinition>>();
  /** Files that loaded or went away since, kept apart until the change as a whole is taken. */
  const pending = new Map<string, ReadonlyArray<WorkflowDefinition> | null>();
  const broken = new Map<string, WorkflowDefinitionProblem>();
  /** Files whose change clashes with another file or drops what a run needs, and why. */
  const held = new Map<string, Array<WorkflowDefinitionProblem>>();
  let between: ReadonlyArray<WorkflowDefinitionProblem> = [];
  /** Code files in the folder that are not loaded because of their name. */
  let misnamed: ReadonlyArray<WorkflowDefinitionProblem> = [];
  let retrying = false;
  /** What changed in the files waits for an engine that starts with it. */
  let unstarted = false;
  /** Set while an engine did not start: the tries since the last change, and when the next is. */
  let failing: { readonly tries: number; readonly at: number; readonly down: boolean } | undefined;
  /** Nothing runs since an engine did not start; kept while the next try is under way. */
  let down = false;
  /** What the last engine that did not start was asked to run. */
  let failedWith: string | undefined;
  /** Why the last engine did not start, when no file's change is what waits for it. */
  let notStarted: string | null = null;
  const state = yield* SubscriptionRef.make<{ revision: number; problem: string | null }>({
    revision: 0,
    problem: null,
  });
  const told = (problem: WorkflowDefinitionProblem) =>
    problem.file === undefined ? problem.message : `${problem.file}: ${problem.message}`;
  const secrets = yield* KnownSecrets.mask;
  /** For whoever reads them: kept whole until here, as a reason cut first can end inside a secret. */
  const shown = (problems: ReadonlyArray<WorkflowDefinitionProblem>) =>
    Effect.map(secrets, (mask) =>
      problems.map((problem) => ({
        ...problem,
        message: WorkflowStore.detailCut(mask.text(problem.message)),
      })),
    );
  const report = Effect.suspend(() => {
    const problems = [
      ...broken.values(),
      ...[...held.values()].flat(),
      ...misnamed,
      ...between,
      ...(notStarted === null ? [] : [{ message: notStarted }]),
    ];
    return Effect.flatMap(shown(problems), (each) =>
      SubscriptionRef.update(state, (current) => ({
        revision: current.revision + 1,
        problem: each.length === 0 ? null : each.map(told).join("\n"),
      })),
    );
  });

  const directoryMissing = yield* Ref.make(false);
  /** Every name in the folder, or the one file. */
  const entries = Effect.gen(function* () {
    // A folder that is not there yet is empty. One that cannot be read just now is not: it
    // fails, and what was loaded stays.
    if (!more.files) return [];
    if (!(yield* fileSystem.exists(directory))) {
      yield* Ref.set(directoryMissing, true);
      return [];
    }
    if (single) {
      return (yield* fileSystem.exists(target)) ? [path.basename(target)] : [];
    }
    return (yield* fileSystem.readDirectory(directory)).toSorted();
  });
  const definitionNames = (all: ReadonlyArray<string>) =>
    all.filter((entry) => DEFINITION_FILE.test(entry));
  const names = Effect.map(entries, definitionNames);

  /**
   * A fresh engine for these definitions in its own scope, or the failure that stopped it. Built
   * in a fiber of `outer`: a server that stops ends it there, though a reload is not interrupted.
   * An engine built in a closed scope would wait for good for parts that ended at once.
   */
  const build = Effect.fn("WorkflowRuntime.build")(function* (
    definitions: ReadonlyArray<WorkflowDefinition>,
    standsIn = false,
  ) {
    const scope = yield* Scope.fork(outer);
    const layerEngine = yield* engine;
    startable = definitions;
    imported = true;
    const built = yield* Effect.suspend(() =>
      Layer.buildWithScope(layerEngine(definitions), scope),
    ).pipe(
      Effect.provideContext(services),
      Effect.provideService(Workflows.MayExist, standsIn ? () => true : isUnread),
      Effect.forkIn(outer),
      Effect.flatMap(Fiber.await),
    );
    if (Exit.isFailure(built)) yield* Scope.close(scope, Exit.void);
    else {
      engineScope = scope;
      live = Option.getOrUndefined(Context.getOption(built.value, Workflows.LiveVersions));
    }
    return built;
  });
  /** The definitions beside the files could not be read since they last were. */
  let unread = false;
  /** The folder was read at least once: what is not in it is not only late. */
  let isListed = false;
  /** Whether what defines `workflow` could not be read, so that one not known may only be late. */
  const isUnread = (workflow: string) => (more.owns(workflow) ? unread : !isListed);
  /** Ends once these starts are over, or have taken too long. */
  const settled = Effect.fnUntraced(function* (starts: ReadonlySet<Deferred.Deferred<void>>) {
    // Forked, since a timeout cannot cut short what it waits for in here.
    const all = yield* Effect.forEach([...starts], (start) => Deferred.await(start), {
      concurrency: "unbounded",
      discard: true,
    }).pipe(Effect.timeoutOption(STARTS_SETTLE), Effect.forkIn(outer));
    yield* Fiber.await(all);
  });
  /** Notes that `definitions` run, in a new engine or in the one that was up. */
  const nowRuns = (definitions: ReadonlyArray<WorkflowDefinition>) => {
    running = definitions;
    startable = definitions;
    lastRan = definitions;
    down = false;
    failing = undefined;
    failedWith = undefined;
    notStarted = null;
  };
  /** Notes that the engine did not take `definitions`, and when they are tried again. */
  const notTaken = Effect.fnUntraced(function* (
    definitions: ReadonlyArray<WorkflowDefinition>,
    tries: number,
  ) {
    const wait = Math.min(
      Duration.toMillis(BOOT_RETRY) * 2 ** tries,
      Duration.toMillis(BOOT_RETRY_AT_MOST),
    );
    failing = { tries: tries + 1, at: (yield* Clock.currentTimeMillis) + wait, down };
    failedWith = asked(definitions);
    notStarted = null;
  });

  const boot = Effect.fn("WorkflowRuntime.boot")(
    function* (wanted: Effect.Effect<ReadonlyArray<WorkflowDefinition>>) {
      const next = Deferred.makeUnsafe<Workflows.Workflows["Service"]>();
      gone = yield* Clock.currentTimeMillis;
      ready = next;
      const starts = starting;
      starting = new Set();
      yield* settled(starts);
      live = undefined;
      if (engineScope !== undefined) yield* Scope.close(engineScope, Exit.void);
      engineScope = undefined;
      running = [];
      // Read with no engine up: a run stored since the list was read would find no engine for it.
      const definitions = yield* wanted;
      const { tries } = failing ?? { tries: 0 };
      if (definitions.length === 0 && !imported && !(yield* kept)) {
        nowRuns([]);
        yield* Deferred.succeed(next, Workflows.disabled);
        return null;
      }
      const built = yield* build(definitions);
      if (Exit.isSuccess(built)) {
        nowRuns(definitions);
        yield* Deferred.succeed(next, Context.get(built.value, Workflows.Workflows));
        if (definitions.length > 0) {
          yield* Effect.logInfo("Workflows registered", {
            directory,
            workflows: definitions.map(engineTag),
          });
        }
        return null;
      }
      // Stopped by the server that stops: nothing failed, and nothing is to start again.
      if (outer.state._tag === "Closed") {
        yield* Deferred.succeed(next, stopped);
        return null;
      }
      // What ran before comes back, so definitions that cannot start take nothing down.
      const restored = yield* build(lastRan, true);
      if (Exit.isSuccess(restored)) {
        running = lastRan;
        yield* Deferred.succeed(next, Context.get(restored.value, Workflows.Workflows));
      } else {
        // Nobody may be left waiting on an engine that never came up.
        yield* Deferred.succeed(next, stopped);
      }
      // An engine with nothing to run starts when no other does: it runs none of what is asked.
      down = running.length === 0;
      yield* notTaken(definitions, tries);
      return `The workflow engine did not start: ${wholeText(Cause.squash(built.cause))}`;
    },
    // Once `ready` is replaced it must be settled, or every caller waits on it for good.
    Effect.uninterruptible,
  );

  /** Runs these definitions: in the engine that is up, which cuts no step, or else in a new one. */
  const change = Effect.fn("WorkflowRuntime.change")(function* (
    wanted: Effect.Effect<ReadonlyArray<WorkflowDefinition>>,
  ) {
    if (live === undefined) return yield* boot(wanted);
    const definitions = yield* wanted;
    const changed = yield* Effect.exit(
      live.replace(definitions).pipe(Effect.provideService(Workflows.MayExist, isUnread)),
    );
    if (Exit.isSuccess(changed)) {
      nowRuns(definitions);
      // Those under way may be on a version that was just left out: whoever reads the runs next
      // is to see what they store.
      const starts = starting;
      starting = new Set();
      yield* settled(starts);
      return null;
    }
    if (isOutageCause(changed.cause)) {
      // Not counted out like an engine that does not start: nothing was stopped for this try.
      yield* notTaken(definitions, Math.min(failing?.tries ?? 0, BOOT_TRIES - 2));
      return `The change does not run yet, and what ran before still does. Yunoo tries again by itself: ${wholeText(Cause.squash(changed.cause))}`;
    }
    yield* Effect.logWarning(
      "The workflow engine starts again, as it could not take a change while it runs",
      changed.cause,
    );
    return yield* boot(wanted);
  }, Effect.uninterruptible);

  /** The definitions beside the files as last read. */
  let others: ReadonlyArray<WorkflowDefinition> = [];
  /** Tells one set of definitions from another, and one whose version is set aside. */
  const asked = (definitions: ReadonlyArray<WorkflowDefinition>) =>
    definitions.map((each) => `${engineTag(each)}${each.parked ? " aside" : ""}`).join("\n");
  /** The versions among them that no engine can take, by tag: their runs wait. */
  let aside: WorkflowHealth["aside"] = new Map();
  /**
   * The definitions an engine can take. One that breaks would keep every engine from starting: its
   * version as last read runs on, as a version never changes, or its runs wait.
   */
  const soundOf = Effect.fn("WorkflowRuntime.soundOf")(function* (
    read: ReadonlyArray<WorkflowDefinition | UnsoundDefinition>,
  ) {
    const wasAside = aside;
    const nowAside = new Map<string, "unreadable" | "broken">();
    const sound: Array<WorkflowDefinition> = [];
    for (const each of read) {
      const tag = engineTag(each);
      const problem = "problem" in each ? each.problem : unsound(each);
      if (problem === null && !("problem" in each)) {
        sound.push(each);
        continue;
      }
      const known = others.find((other) => engineTag(other) === tag && !other.parked);
      sound.push(known ?? parked(each));
      if (known !== undefined) continue;
      nowAside.set(tag, "unreadable" in each && each.unreadable ? "unreadable" : "broken");
      if (!wasAside.has(tag)) {
        yield* Effect.logWarning("A version of an automation cannot run", {
          version: tag,
          problem,
        });
      }
    }
    aside = nowAside;
    return sound;
  });
  const withMore = (files: ReadonlyArray<WorkflowDefinition>) =>
    more
      .definitions(() => startable.filter((each) => !more.owns(each.name)))
      .pipe(
        Effect.flatMap(soundOf),
        Effect.map((read) => {
          others = read;
          unread = false;
        }),
        Effect.catchCause((cause) => {
          unread = true;
          return Effect.logWarning("The automations to run could not be read", cause);
        }),
        Effect.map(() => [...files, ...others]),
      );

  // With no engine up no run can move, so the runs last seen still need their versions.
  let lastUnfinished: Effect.Success<Workflows.Workflows["Service"]["unfinished"]> = [];
  const unfinished = Effect.suspend(() =>
    live === undefined && running.length === 0
      ? Effect.succeed(lastUnfinished)
      : Effect.flatMap(Deferred.await(ready), (service) => service.unfinished).pipe(
          Effect.tap((runs) =>
            Effect.sync(() => {
              lastUnfinished = runs;
            }),
          ),
        ),
  );
  /** The runs whose versions files must keep. */
  const fileRuns = Effect.map(unfinished, (runs) => runs.filter((run) => !more.owns(run.workflow)));
  /** The workflows the file at `from` defines, or what is wrong with it as the file `name`. */
  const load = Effect.fn("WorkflowRuntime.load")(function* (from: string, name: string) {
    const load = ++loads;
    const imports = new Set<string>();
    const definitions = yield* loadDefinitions(from, load, imports).pipe(
      Effect.provideContext(services),
      Effect.result,
    );
    const helpers = [...imports].toSorted();
    if (definitions._tag === "Failure") {
      return { problem: loadProblem(definitions.failure, from, name), helpers } as const;
    }
    // Alone and with no runs to keep, a file can only be wrong by defining a version twice.
    const twice = definitionProblems([{ name, definitions: definitions.success }], [])[0];
    if (twice !== undefined) {
      return { problem: { ...twice.problem, file: name }, helpers } as const;
    }
    const checked = definitions.success.map((each) => ({ each, problem: unsound(each) }));
    const wrong = checked.find(({ problem }) => problem !== null);
    if (wrong === undefined) return { definitions: definitions.success, helpers } as const;
    return {
      problem: { message: `${engineTag(wrong.each)} cannot run: ${wrong.problem}`, file: name },
      helpers,
      sound: checked.map(({ each, problem }) => (problem === null ? each : parked(each))),
    } as const;
  });
  /** What would run with these files, in the folder's order. */
  const gathered = (files: ReadonlyMap<string, ReadonlyArray<WorkflowDefinition>>) =>
    [...files]
      .toSorted(([left], [right]) => left.localeCompare(right))
      .map(([name, definitions]) => ({ name, definitions }));

  // Set once `reload` exists, which it schedules again; the indirection keeps its type inferred.
  let retryLater: Effect.Effect<void> = Effect.void;
  /** Take in what changed in the folder, and run the result unless something is wrong with it. */
  const reload = Effect.fn("WorkflowRuntime.reload")(function* () {
    const listed = yield* Effect.option(entries);
    if (Option.isNone(listed)) {
      yield* Effect.logWarning(
        "The workflows folder could not be read; its workflows stay as they are",
      );
      yield* retryLater;
      return false;
    }
    isListed = true;
    const present = definitionNames(listed.value);
    // A leading dot keeps a file out on purpose; any other code file left out is a surprise.
    const wasMisnamed = misnamed;
    misnamed = listed.value
      .filter((entry) => /^[^.].*\.(ts|mts|js|mjs)$/.test(entry) && !DEFINITION_FILE.test(entry))
      .map((entry) => ({ message: `It is not loaded. ${NAMING}`, file: entry }));
    const renamed =
      misnamed.map((problem) => problem.file).join("/") !==
      wasMisnamed.map((problem) => problem.file).join("/");
    let changed = false;
    for (const problem of misnamed) {
      if (!wasMisnamed.some((known) => known.file === problem.file)) {
        yield* Effect.logWarning(
          "A file in the workflows folder is not loaded because of its name",
          problem,
        );
      }
    }
    for (const name of present) {
      const file = path.join(directory, name);
      const source = yield* fileSystem.readFileString(file).pipe(Effect.option);
      if (Option.isNone(source)) continue;
      if (seen.get(name) === (yield* snapshot(source.value, helpers.get(name) ?? []))) continue;
      changed = true;
      const loaded = yield* load(file, name);
      helpers.set(name, loaded.helpers);
      seen.set(name, yield* snapshot(source.value, loaded.helpers));
      if (loaded.definitions === undefined) {
        broken.set(name, loaded.problem);
        // With no version of the file from before to run on, what it has that is sound runs.
        if (loaded.sound !== undefined && !good.has(name)) pending.set(name, loaded.sound);
        else pending.delete(name);
        yield* Effect.logWarning("A workflow definitions file was not loaded", loaded.problem);
        continue;
      }
      broken.delete(name);
      pending.set(name, loaded.definitions);
    }
    for (const name of [...seen.keys()].filter((known) => !present.includes(known))) {
      seen.delete(name);
      helpers.delete(name);
      pending.set(name, null);
      broken.delete(name);
      changed = true;
    }
    // Asked again while something stands between files: the runs that held a version may be over.
    if (!changed && between.length === 0 && held.size === 0) {
      if (renamed) yield* report;
      return true;
    }
    if (changed) failing = undefined;
    const runs = yield* fileRuns;
    // A change that clashes is held back like a file that does not load: that file keeps its last
    // good version, a new one stays out, and every other change is taken.
    held.clear();
    const merged = () => {
      const files = new Map(good);
      for (const [name, definitions] of pending) {
        if (held.has(name)) continue;
        if (definitions === null) files.delete(name);
        else files.set(name, definitions);
      }
      return files;
    };
    let next = new Map(good);
    let problems: ReturnType<typeof definitionProblems> = [];
    let blamed = true;
    while (blamed) {
      blamed = false;
      next = merged();
      problems = definitionProblems(gathered(next), runs, good);
      for (const { problem, files: involved, clash } of problems) {
        const changing = involved.filter((name) => pending.has(name) && !held.has(name));
        // Between new files that define the same workflow, the first in the folder's order stays.
        const culprits =
          clash && changing.length === involved.length ? changing.slice(1) : changing;
        for (const name of culprits) {
          held.set(name, [...(held.get(name) ?? []), { ...problem, file: name }]);
          blamed = true;
        }
      }
    }
    if (held.size > 0) {
      yield* Effect.logWarning("Some workflow definition changes were not taken", {
        problems: [...held.values()].flat(),
      });
    }
    // What is left was so before any of these changes, so it holds none of them back.
    const standing = problems.map((entry) => entry.problem);
    if (standing.length > 0) {
      yield* Effect.logWarning("Workflow definitions have problems", { problems: standing });
    }
    let taking = [...pending.keys()].filter((name) => !held.has(name));
    // An engine that did not start is tried again, as the runs it tripped on may have ended.
    if (taking.length === 0 && !unstarted) {
      between = standing;
      yield* report;
      return true;
    }
    let failed: string | null;
    let late: ReturnType<typeof definitionProblems>;
    do {
      failed = yield* change(withMore(gathered(next).flatMap((file) => file.definitions)));
      // A run can start between the check above and the end of the engine it is on: the change
      // that drops its version is held back all the same.
      const stored = failed === null ? yield* (yield* Deferred.await(ready)).unfinished : [];
      late = definitionProblems(
        gathered(next),
        stored.filter((run) => !more.owns(run.workflow)),
        good,
      ).filter(({ files: involved }) => involved.some((name) => taking.includes(name)));
      for (const { problem, files: involved } of late) {
        for (const name of involved.filter((each) => taking.includes(each))) {
          held.set(name, [...(held.get(name) ?? []), { ...problem, file: name }]);
        }
      }
      taking = taking.filter((name) => !held.has(name));
      next = merged();
    } while (late.length > 0);
    unstarted = failed !== null;
    // Kept pending until an engine runs them, so a retry still checks them against the runs of
    // the definitions that came back.
    if (failed === null) {
      good.clear();
      for (const [name, definitions] of next) good.set(name, definitions);
      for (const name of taking) pending.delete(name);
    }
    between = failed === null ? standing : [...standing, { message: failed }];
    yield* report;
    return true;
  });

  retryLater = Effect.suspend(() => {
    if (retrying) return Effect.void;
    retrying = true;
    return Effect.suspend(() => {
      retrying = false;
      return lock.withPermits(1)(reload());
    }).pipe(
      Effect.delay(LIST_RETRY),
      Effect.catchCause((cause) =>
        Effect.logWarning("Reloading workflow definitions failed", Cause.pretty(cause)),
      ),
      Effect.forkIn(outer),
      Effect.asVoid,
    );
  });

  yield* lock.withPermits(1)(reload());

  /** What the files that run now give, with the other definitions as they are now. */
  const wantedNow = Effect.suspend(() =>
    withMore(gathered(good).flatMap((file) => file.definitions)),
  );
  const refresh = Effect.gen(function* () {
    const failed = yield* change(wantedNow);
    notStarted = failed;
    if (failed !== null) yield* Effect.logWarning(failed);
    // The files' change is still to be tried: this engine runs without it.
    else if (unstarted) {
      failing = { tries: 0, at: yield* Clock.currentTimeMillis, down: false };
    }
    yield* report;
  });
  const changedNow = Effect.suspend(() => {
    failing = undefined;
    return refresh;
  });
  // No file defines anything yet, though runs kept from before may still be read.
  if (!(yield* Deferred.isDone(ready))) yield* lock.withPermits(1)(refresh);
  // The other definitions changed: the files that run now run on beside them.
  yield* more.changes.pipe(
    Stream.runForEach(() => lock.withPermits(1)(changedNow)),
    Effect.forkIn(outer),
  );
  /**
   * Takes in the version of a run stored too late for the reload that dropped it, the definitions
   * a reload could not read, and the versions set aside that are sound by now.
   */
  const takeStrays = Effect.gen(function* () {
    if (unread) {
      yield* wantedNow;
      if (!unread) yield* changedNow;
      return;
    }
    if (aside.size > 0) {
      const wanted = yield* wantedNow;
      const back = wanted.some(
        (each) =>
          !each.parked && running.some((now) => now.parked && engineTag(now) === engineTag(each)),
      );
      // Not when an engine was just asked for the same and did not start: its tries are counted.
      if (back && asked(wanted) !== failedWith) return yield* changedNow;
    }
    // An engine that did not start with them would not now.
    if (failing !== undefined) return;
    const loaded = live === undefined ? new Set(running.map(engineTag)) : yield* live.tags;
    const runs = yield* (yield* Deferred.await(ready)).unfinished;
    const strays = new Set(
      runs
        .filter((run) => more.owns(run.workflow))
        .map((run) => engineTag({ name: run.workflow, version: run.version }))
        .filter((tag) => !loaded.has(tag)),
    );
    if (strays.size === 0) return;
    if ((yield* wantedNow).some((definition) => strays.has(engineTag(definition)))) yield* refresh;
  });

  // The folder, not a file: an editor that saves by renaming replaces the file it was watching.
  // Its subfolders too, where shared helpers live, so a helper edit alone reaches the rescan.
  // A watch that fails ends; `watchDirectoryPath` opens it again, and its first event rescans
  // for edits made while nothing was watching.
  const watchFolder = Stream.unwrap(
    Effect.gen(function* () {
      const watching = yield* Deferred.make<void>();
      const onReady = () => Deferred.doneUnsafe(watching, Exit.void);
      return Stream.merge(
        fileSystem.watch(directory, { onReady, recursive: !single }).pipe(Stream.as(undefined)),
        Stream.fromEffect(Deferred.await(watching)),
        { haltStrategy: "left" },
      );
    }),
  ).pipe(
    Stream.catchCause((cause) =>
      Cause.hasInterruptsOnly(cause)
        ? Stream.empty
        : Stream.fromEffectDrain(
            Effect.logWarning(
              "Workflow definitions are not watched for changes",
              Cause.pretty(cause),
            ),
          ),
    ),
  );
  yield* (
    more.files
      ? watchDirectoryPath(directory, watchFolder, Ref.getAndSet(directoryMissing, false))
      : Stream.empty
  ).pipe(
    Stream.debounce(RELOAD_SETTLE),
    Stream.runForEach(() =>
      lock
        .withPermits(1)(reload())
        .pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Reloading workflow definitions failed", Cause.pretty(cause)),
          ),
        ),
    ),
    Effect.forkIn(outer),
  );

  const tend = Effect.gen(function* () {
    if (failing !== undefined && (failing.down || failing.tries < BOOT_TRIES)) {
      if ((yield* Clock.currentTimeMillis) < failing.at) return;
      yield* unstarted ? reload() : refresh;
      return;
    }
    if (held.size > 0 && !unstarted) yield* reload();
    yield* takeStrays;
  });
  yield* Effect.sleep(HELD_RETRY).pipe(
    Effect.andThen(lock.withPermits(1)(tend)),
    Effect.catchCause((cause) =>
      Effect.logWarning("Reloading workflow definitions failed", Cause.pretty(cause)),
    ),
    Effect.forever,
    Effect.forkIn(outer),
  );

  const current = Effect.suspend(() => Deferred.await(ready));
  // A watcher outlives the engine it began on: each reload hands it the next one's stream.
  const followed = <A>(pick: (service: Workflows.Workflows["Service"]) => Stream.Stream<A>) =>
    SubscriptionRef.changes(state).pipe(
      Stream.switchMap((at) =>
        Stream.unwrap(Effect.map(current, pick)).pipe(Stream.map((value) => [value, at] as const)),
      ),
    );
  /**
   * Noted before the engine is up: the reload after it waits for this start, so publications that
   * follow each other cannot keep it waiting, and none reads its runs while one is being stored.
   */
  const settledFirst = <A, E>(
    use: (on: typeof ready, gone: number) => Effect.Effect<A, E>,
  ): Effect.Effect<A, E> =>
    Effect.acquireUseRelease(
      Effect.sync(() => {
        const start = { on: ready, gone, among: starting, over: Deferred.makeUnsafe<void>() };
        start.among.add(start.over);
        return start;
      }),
      (start) => use(start.on, start.gone),
      (start) =>
        Effect.suspend(() => {
          start.among.delete(start.over);
          return Deferred.succeed(start.over, undefined);
        }),
    );
  /** Each workflow with the file that defines it, and whether that file is wrong or gone now. */
  const withFiles = (workflows: ReadonlyArray<WorkflowSummary>) => {
    const files = new Map<string, string>();
    for (const [file, definitions] of [...good, ...pending]) {
      for (const { name } of definitions ?? []) files.set(name, file);
    }
    return workflows.map((workflow) => {
      const file = files.get(workflow.name);
      if (file === undefined) return workflow;
      // Kept for a run that is not over: there is no file to open any more.
      if (pending.get(file) === null) return { ...workflow, isFileGone: true, hasProblem: true };
      const hasProblem = broken.has(file) || held.has(file);
      return { ...workflow, file, ...(hasProblem ? { hasProblem } : {}) };
    });
  };
  /** Says of an answer the engine refused whether its workflow is only not loaded yet. */
  const heldBecause = ({ workflow }: Workflows.WorkflowAnswerHeldError) =>
    new Workflows.WorkflowAnswerHeldError({
      workflow,
      isLoading: isUnread(workflow),
    });
  const service = Workflows.Workflows.of({
    start: Effect.fn("Workflows.start")(function* (...input) {
      return yield* settledFirst((on, since) =>
        Effect.flatMap(readySoon(on, since, stop), (live) => live.start(...input)),
      );
    }),
    signal: Effect.fn("Workflows.signal")(function* (...input) {
      return yield* (yield* current)
        .signal(...input)
        .pipe(Effect.catchTags({ WorkflowAnswerHeldError: heldBecause }));
    }),
    answer: Effect.fn("Workflows.answer")(function* (...input) {
      return yield* (yield* current)
        .answer(...input)
        .pipe(Effect.catchTags({ WorkflowAnswerHeldError: heldBecause }));
    }),
    resume: Effect.fn("Workflows.resume")(function* (...input) {
      return yield* (yield* current).resume(...input);
    }),
    cancel: Effect.fn("Workflows.cancel")(function* (...input) {
      return yield* (yield* current).cancel(...input);
    }),
    sayStopped: Effect.fn("Workflows.sayStopped")(function* (...input) {
      return yield* (yield* current).sayStopped(...input);
    }),
    cancelQueued: Effect.fn("Workflows.cancelQueued")(function* (...input) {
      return yield* (yield* current).cancelQueued(...input);
    }),
    withdraw: Effect.fn("Workflows.withdraw")(function* (...input) {
      return yield* (yield* current).withdraw(...input);
    }),
    get: Effect.fn("Workflows.get")(function* (...input) {
      return yield* (yield* current).get(...input);
    }),
    list: Effect.fn("Workflows.list")(function* (...input) {
      return yield* (yield* current).list(...input);
    }),
    about: Effect.fn("Workflows.about")(function* (...input) {
      return yield* (yield* current).about(...input);
    }),
    history: Effect.fn("Workflows.history")(function* (...input) {
      return yield* (yield* current).history(...input);
    }),
    waitFor: Effect.fn("Workflows.waitFor")(function* (...input) {
      // A reload replaces the engine, and a wait on the old one would never hear of the run again.
      while (true) {
        // Noted before the engine is read, so a reload that lands in between is still heard of.
        const { revision } = yield* SubscriptionRef.get(state);
        const live = yield* current;
        const reloaded = SubscriptionRef.changes(state).pipe(
          Stream.filter((at) => at.revision !== revision),
          Stream.runHead,
        );
        const waited = yield* live
          .waitFor(...input)
          .pipe(Effect.asSome, Effect.raceFirst(Effect.as(reloaded, Option.none())));
        if (Option.isSome(waited)) return waited.value;
      }
    }),
    questions: Effect.flatMap(current, (live) => live.questions),
    unfinished: Effect.flatMap(current, (live) => live.unfinished),
    pausedForPerson: Effect.flatMap(current, (live) => live.pausedForPerson),
    hooks: Effect.flatMap(current, (live) => live.hooks),
    deliver: Effect.fn("Workflows.deliver")(function* (...input) {
      return yield* settledFirst((on) =>
        Effect.flatMap(takenIn(Deferred.await(on), stop), (live) => live.deliver(...input)),
      );
    }),
    stored: Effect.fn("Workflows.stored")(function* (...input) {
      return yield* (yield* current).stored(...input);
    }),
    storeSet: Effect.fn("Workflows.storeSet")(function* (...input) {
      return yield* (yield* current).storeSet(...input);
    }),
    storeDelete: Effect.fn("Workflows.storeDelete")(function* (...input) {
      return yield* (yield* current).storeDelete(...input);
    }),
    // Every reload starts a watcher over on a whole list, which is where the definition rides.
    watch: followed((live) => live.watch).pipe(
      Stream.map(([update, at]) =>
        "_tag" in update
          ? update
          : { ...update, workflows: withFiles(update.workflows), definition: at },
      ),
    ),
    counts: followed((live) => live.counts).pipe(Stream.map(([counts]) => counts)),
    sweep: Effect.flatMap(current, (live) => live.sweep),
  });

  const alone = { message: `This server reads its workflows from ${target} alone.` };
  /** Why `name` cannot be a file here, if it cannot. */
  const refused = (name: string): WorkflowDefinitionProblem | undefined =>
    single && name !== path.basename(target)
      ? alone
      : DEFINITION_FILE.test(name)
        ? undefined
        : { message: NAMING };
  /** What is wrong with the folder once `change` is made to the files that load. */
  const wouldBreak = Effect.fn("WorkflowRuntime.wouldBreak")(function* (
    change: (files: Map<string, ReadonlyArray<WorkflowDefinition>>) => void,
  ) {
    const files = new Map(good);
    change(files);
    return definitionProblems(gathered(files), yield* fileRuns, good).map((entry) => entry.problem);
  });

  const refusal = (problems: ReadonlyArray<WorkflowDefinitionProblem>) => ({
    changed: false,
    problems,
  });
  /** What keeps a change to the file `name` from running, once it is made on disk. */
  const taken = Effect.fn("WorkflowRuntime.taken")(function* (name: string) {
    const listed = yield* reload();
    const problem = broken.get(name);
    return {
      changed: true,
      problems: listed
        ? [...(problem === undefined ? [] : [problem]), ...(held.get(name) ?? []), ...between]
        : [{ message: `${directory} could not be read just now, so the change does not run yet.` }],
    };
  });

  const save = Effect.fn("WorkflowRuntime.save")(function* (
    name: string,
    source: string,
    from: string | undefined,
  ) {
    const no = refused(name);
    if (no !== undefined) return refusal([no]);
    const file = path.join(directory, name);
    // Beside the real file, so what it imports resolves the same way. The dot keeps it out.
    const draft = path.join(directory, `.${name}.check-${loads + 1}${path.extname(name)}`);
    const checked = yield* fileSystem.writeFileString(draft, source).pipe(
      Effect.andThen(load(draft, name)),
      Effect.ensuring(Effect.ignore(fileSystem.remove(draft))),
      Effect.catchTags({
        PlatformError: (error) =>
          Effect.succeed({
            problem: { message: `Could not write in ${directory}: ${wholeText(error)}` },
          } as const),
      }),
    );
    if (!("definitions" in checked)) return refusal([checked.problem]);
    const definitions = checked.definitions;
    const problems = yield* wouldBreak((files) => files.set(name, definitions));
    if (problems.length > 0) return refusal(problems);
    if (from !== undefined) {
      const now = yield* fileSystem.readFileString(file).pipe(
        Effect.catchIf(
          (error) => error.reason._tag === "NotFound",
          () => Effect.succeed(""),
        ),
        Effect.result,
      );
      if (now._tag === "Failure") {
        return refusal([{ message: `Could not read ${file}: ${wholeText(now.failure)}` }]);
      }
      if (now.success !== from) return { ...refusal([]), onDisk: now.success };
    }
    const written = yield* fileSystem.writeFileString(file, source).pipe(Effect.result);
    if (written._tag === "Failure") {
      return refusal([{ message: `Could not write ${file}: ${wholeText(written.failure)}` }]);
    }
    return yield* taken(name);
  });

  const remove = Effect.fn("WorkflowRuntime.remove")(function* (name: string) {
    const file = path.join(directory, name);
    const no = single ? alone : refused(name);
    if (no !== undefined) return refusal([no]);
    const problems = yield* wouldBreak((files) => files.delete(name));
    if (problems.length > 0) return refusal(problems);
    const source = yield* fileSystem.readFileString(file).pipe(Effect.option);
    const removed = yield* fileSystem.remove(file).pipe(Effect.result);
    if (removed._tag === "Failure") {
      return refusal([{ message: `Could not delete ${name}: ${wholeText(removed.failure)}` }]);
    }
    const result = yield* taken(name);
    const needed = held.get(name);
    if (needed === undefined || Option.isNone(source)) return result;
    // A run started on it meanwhile. Without its file, a server that starts again could not end it.
    const back = yield* fileSystem.writeFileString(file, source.value).pipe(Effect.result);
    if (back._tag === "Failure") return result;
    yield* reload();
    return refusal(needed);
  });

  return Context.make(Workflows.Workflows, service).pipe(
    Context.add(
      WorkflowDefinitions,
      WorkflowDefinitions.of({
        read: Effect.gen(function* () {
          const files = yield* Effect.forEach(
            yield* Effect.orElseSucceed(names, () => []),
            (name) =>
              fileSystem.readFileString(path.join(directory, name)).pipe(
                Effect.orElseSucceed(() => ""),
                Effect.map((source) => {
                  const problem = broken.get(name);
                  return {
                    name,
                    source,
                    // A change waiting on an engine that did not start is what the file defines.
                    workflows: (
                      (held.has(name) ? undefined : pending.get(name)) ??
                      good.get(name) ??
                      []
                    ).map(engineTag),
                    problems: [
                      ...(problem === undefined ? [] : [problem]),
                      ...(held.get(name) ?? []),
                    ],
                  };
                }),
              ),
          );
          const at = yield* SubscriptionRef.get(state);
          // A file held back after it was deleted has no entry of its own to say so.
          const gone = [...held]
            .filter(([name]) => !files.some((file) => file.name === name))
            .flatMap(([, problems]) => problems);
          return {
            directory,
            single,
            files: yield* Effect.forEach(files, (file) =>
              Effect.map(shown(file.problems), (problems) => ({ ...file, problems })),
            ),
            problems: yield* shown([...misnamed, ...between, ...gone]),
            ...at,
          };
        }),
        save: Effect.fn("WorkflowDefinitions.save")(function* (name, source, from) {
          const answer = yield* lock.withPermits(1)(save(name, source, from));
          return { ...answer, problems: yield* shown(answer.problems) };
        }),
        remove: Effect.fn("WorkflowDefinitions.remove")(function* (name) {
          const answer = yield* lock.withPermits(1)(remove(name));
          return { ...answer, problems: yield* shown(answer.problems) };
        }),
        health: Effect.sync(() => ({ stopped: down, aside, unread })),
      }),
    ),
  );
});

/**
 * Workflows behind a person's consent. While off, `runtime` is not run: no definition file loads and
 * no engine runs, and every request is refused. Turning on runs it in a scope of its own, which
 * turning off closes; runs stay stored and go on once it is on again. `where` is as for `make`.
 */
export const gate = Effect.fn("WorkflowRuntime.gate")(function* <E, R>(
  runtime: Effect.Effect<
    Context.Context<Workflows.Workflows | WorkflowDefinitions>,
    E,
    R | Scope.Scope
  >,
  where: string,
  /** False while the engine runs for other definitions alone: the files then read as off. */
  files: Effect.Effect<boolean> = Effect.succeed(true),
) {
  const path = yield* Path.Path;
  const stop = yield* ServerStop;
  const outer = yield* Scope.Scope;
  const services = yield* Effect.context<R>();
  const target = path.resolve(where);
  const single = DEFINITION_FILE.test(path.basename(target));
  const off = { message: Workflows.OFF };
  const offDefinitions = WorkflowDefinitions.of({
    read: Effect.succeed({
      directory: single ? path.dirname(target) : target,
      single,
      files: [],
      problems: [off],
      revision: 0,
      problem: null,
    }),
    save: Effect.fn("WorkflowDefinitions.save")(function* () {
      return yield* Effect.succeed({ changed: false, problems: [off] });
    }),
    remove: Effect.fn("WorkflowDefinitions.remove")(function* () {
      return yield* Effect.succeed({ changed: false, problems: [off] });
    }),
    health: Effect.succeed(HEALTHY),
  });
  const offContext = Context.make(Workflows.Workflows, Workflows.off).pipe(
    Context.add(WorkflowDefinitions, offDefinitions),
  );

  const lock = yield* Semaphore.make(1);
  let ready = Deferred.makeUnsafe<Context.Context<Workflows.Workflows | WorkflowDefinitions>>();
  Deferred.doneUnsafe(ready, Exit.succeed(offContext));
  let gone = 0;
  let scope: Scope.Closeable | undefined;
  const turns = yield* SubscriptionRef.make(0);

  const turn = Effect.fn("WorkflowRuntime.turn")(
    function* (on: boolean) {
      if (on === (scope !== undefined)) return;
      const next =
        Deferred.makeUnsafe<Context.Context<Workflows.Workflows | WorkflowDefinitions>>();
      gone = yield* Clock.currentTimeMillis;
      ready = next;
      if (scope !== undefined) yield* Scope.close(scope, Exit.void);
      scope = undefined;
      if (on) {
        const opened = yield* Scope.fork(outer);
        const started = yield* runtime.pipe(
          Effect.provideService(Scope.Scope, opened),
          Effect.provideContext(services),
          Effect.exit,
        );
        if (Exit.isSuccess(started)) {
          scope = opened;
          yield* Deferred.succeed(next, started.value);
        } else {
          yield* Scope.close(opened, Exit.void);
          yield* Effect.logWarning("Workflows did not start", Cause.pretty(started.cause));
        }
      }
      if (scope === undefined) yield* Deferred.succeed(next, offContext);
      yield* SubscriptionRef.update(turns, (count) => count + 1);
      yield* Effect.logInfo(scope === undefined ? "Workflows are off" : "Workflows are on");
    },
    // Once `ready` is replaced it must be settled, or every caller waits on it for good.
    Effect.uninterruptible,
    lock.withPermits(1),
  );

  const live = Effect.suspend(() => Deferred.await(ready));
  const current = Effect.map(live, Context.get(Workflows.Workflows));
  const definitions = Effect.flatMap(files, (on) =>
    on ? Effect.map(live, Context.get(WorkflowDefinitions)) : Effect.succeed(offDefinitions),
  );
  // A watcher outlives a turn: each one hands it the next service's stream.
  const followed = <A>(pick: (service: Workflows.Workflows["Service"]) => Stream.Stream<A>) =>
    SubscriptionRef.changes(turns).pipe(
      Stream.switchMap(() => Stream.unwrap(Effect.map(current, pick))),
    );
  const service = Workflows.Workflows.of({
    start: Effect.fn("Workflows.start")(function* (...input) {
      const service = Context.get(yield* readySoon(ready, gone, stop), Workflows.Workflows);
      return yield* service.start(...input);
    }),
    signal: Effect.fn("Workflows.signal")(function* (...input) {
      return yield* (yield* current).signal(...input);
    }),
    answer: Effect.fn("Workflows.answer")(function* (...input) {
      return yield* (yield* current).answer(...input);
    }),
    resume: Effect.fn("Workflows.resume")(function* (...input) {
      return yield* (yield* current).resume(...input);
    }),
    cancel: Effect.fn("Workflows.cancel")(function* (...input) {
      return yield* (yield* current).cancel(...input);
    }),
    sayStopped: Effect.fn("Workflows.sayStopped")(function* (...input) {
      return yield* (yield* current).sayStopped(...input);
    }),
    cancelQueued: Effect.fn("Workflows.cancelQueued")(function* (...input) {
      return yield* (yield* current).cancelQueued(...input);
    }),
    withdraw: Effect.fn("Workflows.withdraw")(function* (...input) {
      return yield* (yield* current).withdraw(...input);
    }),
    get: Effect.fn("Workflows.get")(function* (...input) {
      return yield* (yield* current).get(...input);
    }),
    list: Effect.fn("Workflows.list")(function* (...input) {
      return yield* (yield* current).list(...input);
    }),
    about: Effect.fn("Workflows.about")(function* (...input) {
      return yield* (yield* current).about(...input);
    }),
    history: Effect.fn("Workflows.history")(function* (...input) {
      return yield* (yield* current).history(...input);
    }),
    waitFor: Effect.fn("Workflows.waitFor")(function* (...input) {
      // Off, nothing changes a run; a wait goes on once workflows are on again.
      while (true) {
        const turned = yield* SubscriptionRef.get(turns);
        const service = yield* current;
        const next = SubscriptionRef.changes(turns).pipe(
          Stream.filter((count) => count !== turned),
          Stream.runHead,
        );
        const waited = yield* service
          .waitFor(...input)
          .pipe(Effect.asSome, Effect.raceFirst(Effect.as(next, Option.none())));
        if (Option.isSome(waited)) return waited.value;
      }
    }),
    questions: Effect.flatMap(current, (service) => service.questions),
    unfinished: Effect.flatMap(current, (service) => service.unfinished),
    pausedForPerson: Effect.flatMap(current, (service) => service.pausedForPerson),
    hooks: Effect.flatMap(current, (service) => service.hooks),
    deliver: Effect.fn("Workflows.deliver")(function* (...input) {
      return yield* (yield* takenIn(current, stop)).deliver(...input);
    }),
    stored: Effect.fn("Workflows.stored")(function* (...input) {
      return yield* (yield* current).stored(...input);
    }),
    storeSet: Effect.fn("Workflows.storeSet")(function* (...input) {
      return yield* (yield* current).storeSet(...input);
    }),
    storeDelete: Effect.fn("Workflows.storeDelete")(function* (...input) {
      return yield* (yield* current).storeDelete(...input);
    }),
    watch: followed((service) => service.watch),
    counts: followed((service) => service.counts),
    sweep: Effect.flatMap(current, (service) => service.sweep),
  });

  return {
    turn,
    context: Context.make(Workflows.Workflows, service).pipe(
      Context.add(
        WorkflowDefinitions,
        WorkflowDefinitions.of({
          read: Effect.flatMap(definitions, (files) => files.read),
          save: Effect.fn("WorkflowDefinitions.save")(function* (name, source, from) {
            return yield* (yield* definitions).save(name, source, from);
          }),
          remove: Effect.fn("WorkflowDefinitions.remove")(function* (name) {
            return yield* (yield* definitions).remove(name);
          }),
          // Of the engine, which automations run on with the files off.
          health: Effect.suspend(() =>
            Deferred.isDoneUnsafe(ready)
              ? Effect.flatMap(live, (context) => Context.get(context, WorkflowDefinitions).health)
              : Effect.succeed(HEALTHY),
          ),
        }),
      ),
    ),
  };
});

/**
 * The workflow service for this server, and its definition files: those in the `workflows`
 * folder of the yunoo home, or wherever `YUNOO_WORKFLOWS` points instead. A file that does not
 * load is reported and never stops the server. None is loaded until a person allowed them
 * (`WorkflowFilesConsent`).
 */
export const layer = Layer.effectContext(
  Effect.gen(function* () {
    const where = yield* definitionTarget;
    const consent = yield* WorkflowFilesConsent.WorkflowFilesConsent;
    const forge = Layer.succeed(WorkflowForge.WorkflowForge, yield* WorkflowForge.WorkflowForge);
    const sql = yield* SqlClient.SqlClient;
    const settings = yield* ServerSettings.ServerSettingsService;
    const automations = yield* Automations.Automations;
    const inbox = yield* AutomationInbox.AutomationInbox;
    const tasks = yield* AutomationTasks.AutomationTasks;
    // What a workflow makes starts no automation.
    const creations = Layer.succeed(WorkflowForge.WorkflowCreations, {
      made: Effect.fn("WorkflowCreations.made")(function* (url: string) {
        yield* inbox.made(url).pipe(Effect.ignore);
      }),
    });
    const changes = yield* settings.subscribeChanges;
    // One engine runs both: workflow files once allowed, automations only with their switch on.
    // Those that hold a scheduled task run all the same: that switch is not about tasks.
    let mode = { files: false, automations: false, isUp: false };
    const automationDefinitions: MoreDefinitions["definitions"] = (runs) =>
      mode.isUp
        ? automations.runnable.pipe(
            Effect.map((versions) => versions.filter(({ isTask }) => mode.automations || isTask)),
            Effect.flatMap(
              Effect.forEach((version) =>
                Effect.try({
                  try: () => {
                    if (!("graph" in version)) throw new Error("Its steps cannot be read.");
                    return automationDefinition({
                      ...version,
                      inbox,
                      tasks,
                      workflowOf: (name) =>
                        runs()
                          .filter((definition) => definition.name === name)
                          .toSorted((left, right) => right.version - left.version)[0],
                    });
                  },
                  catch: (cause) => ({
                    name: Automations.workflowName(version.id),
                    version: version.version,
                    problem: wholeText(cause),
                    unreadable: !("graph" in version),
                    onEnd: closesRequests(inbox),
                  }),
                }).pipe(Effect.catch(Effect.succeed)),
              ),
            ),
          )
        : Effect.succeed([]);
    // Read at each turn, so the engine starts with what is on then.
    const runtime = Effect.gen(function* () {
      // Before the engine reads them: one published while it starts would wait for the next change.
      const changes = yield* automations.subscribeChanges;
      return yield* make(
        Effect.map(
          Effect.promise((): Promise<typeof WorkflowEngine> => import("./WorkflowEngine.ts")),
          (engine) => (definitions) =>
            engine
              .layer(definitions)
              .pipe(
                Layer.provide(WorkflowAgentThreads.layer),
                Layer.provide(forge),
                Layer.provide(creations),
              ),
        ),
        where,
        sql`SELECT 1 FROM workflow_runs LIMIT 1`.pipe(
          Effect.map((rows) => rows.length > 0),
          Effect.orElseSucceed(() => true),
        ),
        {
          files: mode.files,
          definitions: automationDefinitions,
          owns: (workflow) => workflow.startsWith(Automations.AUTOMATION_PREFIX),
          changes,
        },
      );
    });
    const gated = yield* gate(
      runtime,
      where,
      Effect.sync(() => mode.files),
    );
    const modeNow = Effect.gen(function* () {
      const files = yield* consent.isAllowed;
      const automations = yield* settings.getSettings.pipe(
        Effect.map((current) => current.automationsEnabled),
        Effect.orElseSucceed(() => false),
      );
      const hasTask = yield* sql`SELECT 1 FROM automation_tasks LIMIT 1`.pipe(
        Effect.map((rows) => rows.length > 0),
        Effect.orElseSucceed(() => true),
      );
      // Kept up once a task needed it: a one-time task goes as its run ends.
      const isUp =
        files || automations || hasTask || (mode.isUp && !mode.files && !mode.automations);
      return { files, automations, isUp };
    });
    const turns = yield* Semaphore.make(1);
    // A change of either starts the engine again with what is on, and the first task starts
    // one when there is none.
    const turn = Effect.gen(function* () {
      const next = yield* modeNow;
      if (
        next.files === mode.files &&
        next.automations === mode.automations &&
        next.isUp === mode.isUp
      ) {
        return;
      }
      yield* gated.turn(false);
      mode = next;
      yield* gated.turn(next.isUp);
    }).pipe(turns.withPermits(1), Effect.withSpan("WorkflowRuntime.turnMode"));
    yield* turn;
    // The first of `touches` and of the consent comes once each is followed: what was made or
    // decided since `turn` is seen too.
    yield* Stream.mergeAll(
      [
        Stream.map(changes, () => undefined),
        Stream.map(consent.changes, () => undefined),
        automations.touches,
      ],
      { concurrency: "unbounded" },
    ).pipe(
      Stream.runForEach(() => turn),
      Effect.forkScoped,
    );
    return gated.context;
  }),
);
