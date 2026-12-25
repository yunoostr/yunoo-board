// Agent steps as threads: a step's turn is an ordinary thread turn that was asked for a result.
import {
  type BotDetails,
  BotId,
  CommandId,
  MessageId,
  type ModelSelection,
  type OrchestrationV2AppThread,
  type OrchestrationV2RuntimeRequest,
  ProjectId,
  ProviderInstanceId,
  type RunId,
  ThreadId,
} from "@yunoo/contracts";
import {
  SUBAGENT_RESULT_TURN_ITEM_TYPES,
  subagentResultForRun,
} from "@yunoo/provider-core/server/subagentProjection";
import { resolveProjectSettings } from "@yunoo/shared/projectSettings";
import { resolveNewThreadModelSelection } from "@yunoo/shared/usageLimits";
import * as Digest from "effect/crypto/Digest";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { OrchestratorCommandRejectedError } from "../orchestration-v2/Orchestrator.ts";
import * as Bots from "../bots/Bots.ts";
import * as BotAppAccess from "../composio/BotAppAccess.ts";
import * as ComposioClient from "../composio/ComposioClient.ts";
import { botLaunch } from "../bots/botTask.ts";
import * as ThreadIssueService from "../orchestration-v2/ThreadIssueService.ts";
import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as WorkflowAgentLinks from "./WorkflowAgentLinks.ts";
import {
  isProjectPath,
  launchOnContinue,
  WorkflowAgentError,
  WorkflowAgents,
} from "./WorkflowAgents.ts";
import { noteReference } from "./runReferences.ts";
import {
  type IssueAddress,
  linkedPullRequestReferences,
  madeBy,
  WorkflowCreations,
  WorkflowForge,
} from "./WorkflowForge.ts";
import { withoutRoutineSpans } from "@yunoo/shared/observability";
import { shellScript } from "../orchestration-v2/PullRequestSyncReactor.ts";

// A turn can run for hours. Each look is bounded so a wait that lost its event is asked again.
const WAIT_SLICE = Duration.minutes(10);
const ISSUE_LINK_TIMEOUT = Duration.seconds(30);

// A message refused before it was stored says why (such as its length), so the script can fix it.
const isRejected = Schema.is(OrchestratorCommandRejectedError);
const isLaunchError = Schema.is(ThreadLaunch.ThreadLaunchError);
const refusalOf = (cause: unknown): string | undefined =>
  isRejected(cause)
    ? typeof cause.cause === "string"
      ? cause.cause
      : undefined
    : isLaunchError(cause)
      ? refusalOf(cause.cause)
      : undefined;

const decodeJson = Schema.decodeUnknownOption(Schema.Json);
// A skill's file, which reading opens the skill.
const SKILL_FILE_PATH = /[\\/]skills[\\/]([A-Za-z0-9_.-]+)[\\/]SKILL\.md$/;
const READERS = ["cat", "head", "tail", "less", "more", "bat", "nl", "sed"];
const EDITS_IN_PLACE = /^-(?:-in-place|[nErsuz]*i)/;
// What a script is made of: what separates or redirects its commands, then its words. A backslash
// before a letter is kept, as in a Windows path. A comment is none of them.
const SHELL_TOKEN =
  /#[^\n]*|(&>>?|&&|\|\||[;|&\n]|\d*[<>]+&?)|((?:"(?:\\.|[^"\\])*"|'[^']*'|\\[\s"'\\]|[^\s"';|&<>])+)/g;
const SHELL_QUOTED = /"((?:\\.|[^"\\])*)"|'([^']*)'|\\([\s"'\\])/g;
// From a root, a home or a variable: not from the folder the command runs in.
const ROOTED = /^(?:[\\/~$]|[A-Za-z]:)/;

/**
 * `path` seen from `folder`, without its `.` and `..`, its home, drive and separators written one
 * way on any system.
 */
const located = (folder: string, path: string) => {
  const parts: Array<string> = [];
  const whole = (ROOTED.test(path) ? path : `${folder}/${path}`)
    .replace(/^\/?\$(?:HOME\b|\{HOME\})/, "~")
    .replace(/^\/?([A-Za-z]):?(?=[\\/])/, (_drive, letter: string) => `/${letter.toLowerCase()}`);
  for (const part of whole.split(/[\\/]/)) {
    if (part === "..") parts.pop();
    else if (part !== "" && part !== ".") parts.push(part);
  }
  return `/${parts.join("/")}`;
};

/** The files `script`, run in `cwd`, shows: read by a command that only reads, to its output. */
const filesShown = (script: string, cwd: string) => {
  const commands: Array<{
    words: Array<string>;
    after: string;
    piped: boolean;
    toFile: boolean;
  }> = [{ words: [], after: "", piped: false, toFile: false }];
  let skipsTarget = false;
  for (const [, operator, word] of script.matchAll(SHELL_TOKEN)) {
    const command = commands.at(-1)!;
    if (word !== undefined) {
      if (!skipsTarget) {
        command.words.push(
          word.replaceAll(
            SHELL_QUOTED,
            (_whole, double?: string, single?: string, escaped?: string) =>
              double?.replaceAll(/\\(["\\$`])/g, "$1") ?? single ?? escaped ?? "",
          ),
        );
      }
      skipsTarget = false;
      continue;
    }
    if (operator === undefined) continue;
    // What follows is a text given to the command, not commands.
    if (operator.includes("<<")) break;
    if (operator.includes(">")) {
      skipsTarget = true;
      if (!operator.startsWith("2")) command.toFile = true;
    } else if (!operator.includes("<")) {
      command.piped = operator === "|";
      commands.push({ words: [], after: operator, piped: false, toFile: false });
    }
  }
  const reads = commands.map(({ words }) => {
    const name = words[0]?.split("/").at(-1) ?? "";
    return (
      READERS.includes(name) && !(name === "sed" && words.some((word) => EDITS_IN_PLACE.test(word)))
    );
  });
  const shows: Array<boolean> = [];
  for (let at = commands.length - 1; at >= 0; at -= 1) {
    const { piped, toFile } = commands[at]!;
    shows[at] = reads[at] === true && !toFile && (!piped || shows[at + 1] === true);
  }
  const files: Array<string> = [];
  let folder = cwd;
  // How what came before ended, when its own name says so: `false && cat …` reads nothing.
  let ended: "true" | "false" | undefined;
  let skipped = false;
  for (const [at, { words, after }] of commands.entries()) {
    if (after !== "|") {
      skipped = (after === "&&" && ended === "false") || (after === "||" && ended === "true");
    }
    if (skipped) continue;
    ended = words[0] === "true" || words[0] === "false" ? words[0] : undefined;
    if (words[0] === "cd" && words[1] !== undefined) folder = located(folder, words[1]);
    if (shows[at] === true) files.push(...words.slice(1).map((word) => located(folder, word)));
  }
  return files;
};

/** The skill Claude's Skill tool was called with. */
const skillNamed = (input: Schema.Json | undefined) => {
  if (typeof input !== "object" || input === null) return undefined;
  const fields = Object.entries(input);
  const named =
    fields.find(([key]) => key === "skill")?.[1] ?? fields.find(([key]) => key === "command")?.[1];
  return typeof named === "string" && named.trim() !== "" ? named.trim() : undefined;
};

/** One tool call of a thread: a tool and its input, or a command line. */
export type ToolUse =
  | { readonly tool: string | null; readonly input: Schema.Json | undefined }
  | { readonly command: string };

/** Where a thread worked, and which skills it was given there. */
export interface SkillPlaces {
  /** The folders its commands ran in, turn after turn. */
  readonly cwds: ReadonlyArray<string>;
  /**
   * The files of the versions its turns were given of each skill, by name. Left out where nothing
   * chose one, or it is not known: any version of the name is then the bot's.
   */
  readonly given: ReadonlyMap<string, ReadonlyArray<string>> | undefined;
}

/**
 * The bot's skills a thread really opened, and how often: by the Skill tool, or by reading the
 * skill's file. A path only named in a command or a message opens nothing, and neither does a
 * version of the skill the thread was not given.
 */
export const skillsUsed = (
  uses: ReadonlyArray<ToolUse>,
  mine: ReadonlyArray<string>,
  { cwds, given }: SkillPlaces,
) => {
  const counted = new Map<string, number>();
  const count = (name: string | undefined) => {
    if (name !== undefined && mine.includes(name)) counted.set(name, (counted.get(name) ?? 0) + 1);
  };
  const skillOf = new Map(
    [...(given ?? [])].flatMap(([name, files]) =>
      files.map((file) => [located("", file), name] as const),
    ),
  );
  // A path held in a variable cannot be compared: its name says which skill it is.
  const nameOf = (file: string) =>
    given === undefined || file.includes("$") ? SKILL_FILE_PATH.exec(file)?.[1] : skillOf.get(file);
  /** One file, as seen from each folder: a command does not say the one it ran in. */
  const opened = (files: ReadonlyArray<string>) =>
    count(files.map(nameOf).find((name) => name !== undefined));
  for (const use of uses) {
    if ("command" in use) {
      const script = shellScript(use.command);
      const [first = [], ...others] = cwds.map((cwd) => filesShown(script, cwd));
      first.forEach((file, at) => opened([file, ...others.map((files) => files[at] ?? "")]));
    } else if (use.tool === "Skill") {
      count(skillNamed(use.input));
    } else if (
      use.tool === "Read" &&
      typeof use.input === "object" &&
      use.input !== null &&
      !Array.isArray(use.input)
    ) {
      const path = Object.entries(use.input).find(([key]) => key === "file_path")?.[1];
      if (typeof path === "string") opened(cwds.map((cwd) => located(cwd, path)));
    }
  }
  return counted;
};

const failed = (reason: string) => (cause: unknown) =>
  new WorkflowAgentError({
    reason: `${reason}: ${refusalOf(cause) ?? (cause instanceof Error ? cause.message : String(cause))}`,
  });

/**
 * How long a thread waited for a person since `since`, two requests open together counting once,
 * and, while it still waits, since when nobody has answered: its last answer, or its latest
 * question when that came after.
 */
export const waitedFor = (
  requests: ReadonlyArray<OrchestrationV2RuntimeRequest>,
  since: number,
  now: number,
) => {
  // Approvals, questions and sign-ins wait for a person; a tool call the app answers does not.
  const asked = requests.filter((request) => request.kind !== "dynamic_tool_call");
  const spans = asked
    .map((request) => {
      const opened = Math.max(DateTime.toEpochMillis(request.createdAt), since);
      const closed =
        request.status === "pending"
          ? now
          : request.resolvedAt === null
            ? opened
            : DateTime.toEpochMillis(request.resolvedAt);
      return { opened, closed: Math.max(opened, closed) };
    })
    .toSorted((left, right) => left.opened - right.opened);
  // Two asked at once count once: the time is that of their spans joined.
  let waitedMs = 0;
  let current: { opened: number; closed: number } | undefined;
  for (const span of spans) {
    if (current !== undefined && span.opened <= current.closed) {
      current.closed = Math.max(current.closed, span.closed);
      continue;
    }
    if (current !== undefined) waitedMs += current.closed - current.opened;
    current = { ...span };
  }
  if (current !== undefined) waitedMs += current.closed - current.opened;
  const waits = asked.some((request) => request.status === "pending");
  const heard = asked.flatMap((request) =>
    request.status === "pending"
      ? [DateTime.toEpochMillis(request.createdAt)]
      : request.status === "resolved" && request.resolvedAt !== null
        ? [DateTime.toEpochMillis(request.resolvedAt)]
        : [],
  );
  return { waitedMs, waitingSince: waits ? Math.max(since, ...heard) : null };
};

/**
 * What a bot's thread used, counted from what happened in it: its app calls as the app trace
 * holds them, and its skills as its tool calls opened them. Never from what the bot says.
 */
export const makeUsesOf = Effect.gen(function* () {
  const threads = yield* ThreadManagement.ThreadManagementService;
  const bots = yield* Effect.serviceOption(Bots.Bots);
  const appAccess = yield* Effect.serviceOption(BotAppAccess.BotAppAccess);
  const composio = yield* Effect.serviceOption(ComposioClient.ComposioClient);
  const projects = yield* Effect.serviceOption(ProjectService.ProjectService);
  const providers = yield* Effect.serviceOption(ProviderRegistry.ProviderRegistry);
  const rootOf = (id: ProjectId) =>
    Option.isNone(projects)
      ? Effect.succeedNone
      : projects.value.getById(id).pipe(
          Effect.map(Option.map((project) => project.workspaceRoot)),
          Effect.orElseSucceed(() => Option.none<string>()),
        );
  /**
   * Where a thread of `bot` worked, and the skills it was given there: by each of its turns, and
   * as its next one would be.
   */
  const placesOf = Effect.fnUntraced(function* (
    thread: Pick<
      OrchestrationV2AppThread,
      "id" | "createdAt" | "projectId" | "worktreePath" | "providerInstanceId"
    >,
    bot: BotDetails | undefined,
  ) {
    const cwd = thread.worktreePath ?? Option.getOrNull(yield* rootOf(thread.projectId));
    const before =
      Option.isNone(bots) || bot === undefined || bot.skills.length === 0
        ? undefined
        : yield* bots.value.skillsGiven(thread);
    if (Option.isNone(bots) || bot === undefined || before === undefined) {
      return { cwds: [cwd ?? ""], given: undefined };
    }
    const driver = Option.isNone(providers)
      ? undefined
      : (yield* providers.value.getProviders).find(
          (provider) => provider.instanceId === thread.providerInstanceId,
        )?.driver;
    const agent = driver === "claudeAgent" ? "claude" : driver === "codex" ? "codex" : undefined;
    const now: ReadonlyMap<string, ReadonlyArray<string>> = agent === undefined
      ? new Map()
      : yield* bots.value
          .givenSkillFiles({
            id: bot.id,
            agent,
            projectRoot: cwd,
            projectRoots: (yield* Effect.forEach(bot.projects, rootOf)).flatMap(Option.toArray),
          })
          .pipe(Effect.orElseSucceed(() => new Map()));
    return {
      cwds: [...new Set([cwd ?? "", ...before.folders])],
      given: new Map(
        [...before.files.keys(), ...now.keys()].map((name) => [
          name,
          [...(before.files.get(name) ?? []), ...(now.get(name) ?? [])],
        ]),
      ),
    };
  });
  return Effect.fn("WorkflowAgentThreads.uses")(function* (threadId: ThreadId, botName: string) {
    const records = yield* threads
      .getThreadRecords(threadId, ["turnItems"], {
        turnItemTypes: ["dynamic_tool", "command_execution"],
      })
      .pipe(Effect.mapError(failed("Could not read the thread")));
    const apps = Option.isNone(appAccess)
      ? []
      : yield* appAccess.value
          .callsIn(threadId)
          .pipe(Effect.mapError(failed("Could not read the app calls")));
    const bot = Option.isNone(bots)
      ? undefined
      : yield* bots.value
          .get(BotId.make(botName))
          .pipe(Effect.option, Effect.map(Option.getOrUndefined));
    const skills = skillsUsed(
      records.turnItems.flatMap((item): ReadonlyArray<ToolUse> =>
        item.type === "dynamic_tool"
          ? [{ tool: item.toolName, input: Option.getOrUndefined(decodeJson(item.input)) }]
          : item.type === "command_execution"
            ? [{ command: item.input }]
            : [],
      ),
      bot?.skills ?? [],
      yield* placesOf(records.thread, bot),
    );
    // The apps it may use: its accounts, by the app they are on.
    const mine =
      bot === undefined || Option.isNone(appAccess) || Option.isNone(composio)
        ? []
        : yield* Effect.gen(function* () {
            const rights = yield* appAccess.value.of(bot.id);
            const { accounts } = yield* composio.value.accounts;
            return [
              ...new Set(accounts.filter((account) => rights.has(account.id)).map((a) => a.app)),
            ];
          }).pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
    const used = [
      ...apps.map((call) => ({ kind: "app" as const, name: call.app, count: call.count })),
      ...[...skills].map(([name, times]) => ({ kind: "skill" as const, name, count: times })),
    ];
    return {
      used,
      unused: [
        ...mine
          .filter((app) => !apps.some((call) => call.app === app))
          .map((name) => ({ kind: "app" as const, name })),
        ...(bot?.skills ?? [])
          .filter((name) => !skills.has(name))
          .map((name) => ({ kind: "skill" as const, name })),
      ],
    };
  });
});

const make = Effect.gen(function* () {
  const threads = yield* ThreadManagement.ThreadManagementService;
  const launches = yield* ThreadLaunch.ThreadLaunchService;
  const projects = yield* ProjectService.ProjectService;
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const settings = yield* ServerSettings.ServerSettingsService;
  const digest = yield* Digest.Digest;
  const linked = yield* WorkflowAgentLinks.make;
  const forge = yield* WorkflowForge;
  const creations = yield* Effect.serviceOption(WorkflowCreations);
  const threadIssues = yield* ThreadIssueService.ThreadIssueService;
  const bots = yield* Effect.serviceOption(Bots.Bots);
  const usesOf = yield* makeUsesOf;
  const scope = yield* Effect.scope;
  // The step records its turn only once `start` returns, so a slow or down tracker must not
  // hold that up or cost the step its agent.
  const showIssue = (issue: IssueAddress | undefined, threadId: string) =>
    issue === undefined
      ? Effect.void
      : forge.issues.read(issue).pipe(
          Effect.flatMap((detail) =>
            threadIssues.link({
              threadId: ThreadId.make(threadId),
              ref: {
                projectId: detail.projectId,
                tracker: detail.tracker,
                host: detail.host,
                scope: detail.scope,
                key: detail.key,
              },
              url: detail.url,
              displayKey: detail.displayKey,
              title: detail.title,
              source: "agent",
            }),
          ),
          Effect.timeout(ISSUE_LINK_TIMEOUT),
          Effect.catch((error) =>
            Effect.logWarning("Could not link a workflow agent's thread to its issue", {
              threadId,
              cause: error,
            }),
          ),
          Effect.onInterrupt(() =>
            Effect.logWarning("Stopped linking a workflow agent's thread to its issue", {
              threadId,
            }),
          ),
          Effect.forkIn(scope),
          Effect.asVoid,
        );
  // What the agent opened or linked while it worked is part of what its step touched, and,
  // made by a workflow, starts no automation.
  const noteLinked = (threadId: ThreadId, sinceMillis: number | undefined) =>
    threads.getThreadShell(threadId).pipe(
      Effect.flatMap((shell) =>
        shell === null
          ? Effect.void
          : Effect.forEach(
              linkedPullRequestReferences(shell, sinceMillis),
              (reference) =>
                Effect.andThen(
                  noteReference(reference),
                  typeof reference.url === "string"
                    ? madeBy(creations, reference.url)
                    : Effect.void,
                ),
              { discard: true },
            ),
      ),
      Effect.ignore,
    );
  const here = yield* ServerEnvironment.ServerEnvironment.pipe(
    Effect.flatMap((environment) => environment.getEnvironmentId),
  );
  /** The linked environment a step names, or nothing when it names this one. */
  const elsewhere = (environment: string | undefined) =>
    environment === here ? undefined : environment;

  // Thread, message and command ids all derive from the step's key, so a start that is asked for
  // again after a crash finds the turn it already started.
  const idOf = Effect.fn("WorkflowAgentThreads.idOf")(function* (key: string) {
    const hash = yield* digest
      .digest(Digest.sha256, new TextEncoder().encode(key))
      .pipe(Effect.mapError(failed("Could not derive the turn's id")));
    return `workflow:${Hex.encode(hash)}`;
  });

  const projectDefaults = Effect.fn("WorkflowAgentThreads.projectDefaults")(function* (
    projectId: ProjectId,
  ) {
    const project = yield* projects
      .getById(projectId)
      .pipe(Effect.mapError(failed("Could not read the project")));
    if (Option.isNone(project)) {
      return yield* new WorkflowAgentError({ reason: `Project ${projectId} was not found.` });
    }
    const current = yield* settings.getSettings.pipe(
      Effect.mapError(failed("Could not read settings")),
    );
    return resolveProjectSettings(current, projectId, project.value).settings;
  });

  const projectIdOf = Effect.fn("WorkflowAgentThreads.projectIdOf")(function* (project: string) {
    if (!isProjectPath(project)) return ProjectId.make(project);
    const found = yield* projects
      .getByWorkspaceRoot(project)
      .pipe(Effect.mapError(failed("Could not read the project")));
    if (Option.isNone(found)) {
      return yield* new WorkflowAgentError({
        reason: `No project is registered at ${project}.`,
      });
    }
    return found.value.id;
  });

  /**
   * A bot's job, launched as its own task as a scheduled one is: the bot's model, effort and
   * permissions, read now, which the step can only narrow, in a worktree of the bot's project.
   */
  const startBot = Effect.fn("WorkflowAgentThreads.startBot")(function* (
    input: Parameters<WorkflowAgents["Service"]["start"]>[0],
    botName: string,
    id: string,
  ) {
    if (Option.isNone(bots)) {
      return yield* new WorkflowAgentError({ reason: "Bots are not available on this server." });
    }
    const bot = yield* bots.value.get(BotId.make(botName)).pipe(
      Effect.mapError(
        (cause) =>
          new WorkflowAgentError({
            reason:
              cause._tag === "BotNotFoundError"
                ? `Bot ${botName} no longer exists.`
                : `Bot ${botName} could not be read: ${cause.message}`,
          }),
      ),
    );
    const project = input.project ?? bot.projects[0];
    if (project === undefined) {
      return yield* new WorkflowAgentError({
        reason: `${bot.name} has no project to work in. Give the step a project.`,
      });
    }
    const projectId = yield* projectIdOf(project);
    // Only in its own projects: a step cannot send it where a person did not.
    if (!Bots.worksIn(bot, projectId)) {
      return yield* new WorkflowAgentError({
        reason: `${bot.name} does not work in this project. Add it to ${bot.name}'s projects, or pick one of them.`,
      });
    }
    // The project's default model only for a bot that has none of its own.
    const defaults = bot.model === null ? yield* projectDefaults(projectId) : undefined;
    const fallback =
      bot.model ??
      (defaults === undefined
        ? undefined
        : resolveNewThreadModelSelection({
            defaultSelection: defaults.defaultModelSelection,
            fallbackSelection: defaults.fallbackModelSelection,
            providers: yield* providers.getProviders,
            settings: defaults,
            projectId,
            now: DateTime.toEpochMillis(yield* DateTime.now),
          }).selection);
    if (fallback === null || fallback === undefined) {
      return yield* new WorkflowAgentError({
        reason: `${bot.name} has no model, and project ${project} has none either.`,
      });
    }
    const launch = yield* botLaunch(
      bot,
      {
        modelSelection: fallback,
        runtimeMode: bot.permissions,
        workspaceStrategy: input.launch?.workspace ?? { type: "root" },
        ...(input.launch?.runtimeMode === undefined ? {} : { ceiling: input.launch.runtimeMode }),
      },
      yield* providers.getProviders,
    ).pipe(Effect.mapError((cause) => new WorkflowAgentError({ reason: cause.message })));
    const messageId = MessageId.make(id);
    const launched = yield* launches
      .launch({
        commandId: CommandId.make(id),
        threadId: ThreadId.make(id),
        projectId,
        title: input.title,
        titleRenamed: true,
        ...launch,
        botId: bot.id,
        interactionMode: input.launch?.interactionMode ?? "default",
        initialMessage: {
          messageId,
          text: input.prompt,
          attachments: [],
          ...(input.outputSchema === undefined ? {} : { outputSchema: input.outputSchema }),
        },
        createdBy: "system",
        creationSource: "server",
        workflowRun: { environmentId: here, ...input.origin },
      })
      .pipe(Effect.mapError(failed("Could not start the bot's thread")));
    const run = launched.projection.runs.find((candidate) => candidate.userMessageId === messageId);
    if (run === undefined) {
      return yield* new WorkflowAgentError({
        reason: `Thread ${launched.threadId} started without a turn for its first message.`,
      });
    }
    // Deleted while its thread started: the deletion stopped the threads it saw, not this one.
    const still = yield* bots.value.get(bot.id).pipe(Effect.option);
    if (Option.isNone(still)) {
      yield* threads
        .interruptThread({
          projectId,
          threadId: launched.threadId,
          commandId: CommandId.make(`workflow:interrupt:${id}:deleted`),
          reason: `${bot.name} was deleted`,
          runId: run.id,
          followRestart: true,
        })
        .pipe(Effect.ignoreCause({ log: true }));
      return yield* new WorkflowAgentError({
        reason: `${bot.name} was deleted, so its job stopped.`,
      });
    }
    yield* showIssue(input.issue, launched.threadId);
    return { threadId: launched.threadId, turnId: run.id };
  });

  const agents = WorkflowAgents.of({
    start: Effect.fn("WorkflowAgentThreads.start")(function* (input) {
      const id = yield* idOf(input.key);
      const environment = elsewhere(input.environment);
      if (environment !== undefined) return yield* linked.start(input, environment, id, here);
      const commandId = CommandId.make(id);
      const messageId = MessageId.make(id);
      const outputSchema =
        input.outputSchema === undefined ? {} : { outputSchema: input.outputSchema };

      if (input.thread !== undefined) {
        if (input.launch !== undefined) return yield* launchOnContinue;
        const threadId = ThreadId.make(input.thread);
        const shell = yield* threads
          .getThreadShell(threadId)
          .pipe(Effect.mapError(failed("Could not read the thread to continue")));
        if (shell === null || shell.deletedAt !== null) {
          return yield* new WorkflowAgentError({
            reason: `Thread ${input.thread} no longer exists, so it cannot be continued.`,
          });
        }
        const sent = yield* threads
          .sendToThread({
            projectId: shell.projectId,
            commandId,
            threadId,
            messageId,
            text: input.prompt,
            attachments: [],
            mode: "queue",
            ...outputSchema,
            createdBy: "system",
            creationSource: "server",
          })
          .pipe(Effect.mapError(failed("Could not send to the thread")));
        yield* showIssue(input.issue, threadId);
        return { threadId, turnId: sent.run.id };
      }

      if (input.bot !== undefined) return yield* startBot(input, input.bot, id);
      if (input.project === undefined) {
        return yield* new WorkflowAgentError({
          reason: "An agent step needs a `project` to start in, or a `thread` to continue.",
        });
      }
      const projectId = yield* projectIdOf(input.project);
      const defaults = yield* projectDefaults(projectId);
      const modelSelection: ModelSelection | undefined =
        input.model === undefined
          ? (resolveNewThreadModelSelection({
              defaultSelection: defaults.defaultModelSelection,
              fallbackSelection: defaults.fallbackModelSelection,
              providers: yield* providers.getProviders,
              settings: defaults,
              projectId,
              now: DateTime.toEpochMillis(yield* DateTime.now),
            }).selection ?? undefined)
          : {
              instanceId: ProviderInstanceId.make(input.model.instanceId),
              model: input.model.model,
              ...(input.model.options === undefined ? {} : { options: input.model.options }),
            };
      if (modelSelection === undefined) {
        return yield* new WorkflowAgentError({
          reason: `Project ${input.project} has no default model. Give the agent step a \`model\`.`,
        });
      }
      const launched = yield* launches
        .launch({
          commandId,
          threadId: ThreadId.make(id),
          projectId,
          title: input.title,
          titleRenamed: true,
          modelSelection,
          runtimeMode: input.launch?.runtimeMode ?? defaults.defaultRuntimeMode,
          interactionMode: input.launch?.interactionMode ?? "default",
          workspaceStrategy: input.launch?.workspace ?? { type: "root" },
          initialMessage: { messageId, text: input.prompt, attachments: [], ...outputSchema },
          createdBy: "system",
          creationSource: "server",
          workflowRun: { environmentId: here, ...input.origin },
        })
        .pipe(Effect.mapError(failed("Could not start the thread")));
      const run = launched.projection.runs.find(
        (candidate) => candidate.userMessageId === messageId,
      );
      if (run === undefined) {
        return yield* new WorkflowAgentError({
          reason: `Thread ${launched.threadId} started without a turn for its first message.`,
        });
      }
      yield* showIssue(input.issue, launched.threadId);
      return { threadId: launched.threadId, turnId: run.id };
    }),
    result: Effect.fn("WorkflowAgentThreads.result")(function* (turn, options) {
      const environment = elsewhere(turn.environment);
      if (environment !== undefined) return yield* linked.result(turn, environment, options);
      const threadId = ThreadId.make(turn.threadId);
      const shell = yield* threads
        .getThreadShell(threadId)
        .pipe(Effect.mapError(failed("Could not read the thread")));
      if (shell === null) {
        return yield* new WorkflowAgentError({
          reason: `Thread ${turn.threadId} no longer exists.`,
        });
      }
      // The newest turn already seen to end without the result, so quiet is not restarted by it.
      let quietSince = -1;
      while (true) {
        const waited = yield* threads
          .waitForThread({
            projectId: shell.projectId,
            threadId,
            runId: turn.turnId as RunId,
            timeoutMs: Duration.toMillis(WAIT_SLICE),
          })
          .pipe(Effect.mapError(failed("Could not wait for the turn")));
        let run = waited.run;
        if (waited.timedOut || run === null) continue;
        // The agent may have ended its turn to wait for something that will wake it.
        const quiet = options?.quiet;
        const owes = (candidate: NonNullable<typeof waited.run>) =>
          candidate.status === "completed" &&
          candidate.outputSchema !== undefined &&
          candidate.output === undefined;
        while (owes(run)) {
          if (quiet === undefined) break;
          const owed: ThreadManagement.ThreadManagementWaitResult = yield* threads
            .waitForThread({
              projectId: shell.projectId,
              threadId,
              runId: run.id,
              untilOutput: true,
              timeoutMs: Duration.toMillis(quiet),
            })
            .pipe(Effect.mapError(failed("Could not wait for the turn's result")));
          if (owed.run === null) break;
          run = owed.run;
          if (!owed.timedOut) continue;
          // Quiet is counted from the thread's last turn, so one under way is waited out first.
          const latest = yield* threads
            .waitForThread({
              projectId: shell.projectId,
              threadId,
              timeoutMs: Duration.toMillis(WAIT_SLICE),
            })
            .pipe(Effect.mapError(failed("Could not wait for the thread")));
          if (latest.run === null || latest.run.id === run.id) break;
          if (!latest.timedOut && latest.run.ordinal <= quietSince) break;
          quietSince = latest.timedOut ? quietSince : latest.run.ordinal;
        }
        yield* noteLinked(threadId, turn.startedAt);
        if (run.status !== "completed") {
          // Interrupted or cancelled is someone stopping it; the rest is the turn dying.
          const ending = run.status === "failed" ? ("failed" as const) : ("stopped" as const);
          return { ending, detail: run.status, reply: "" };
        }
        const records = yield* threads
          .getThreadRecords(threadId, ["messages", "turnItems", "providerTurns"], {
            messageRoles: ["assistant"],
            messageRunIds: [run.id],
            turnItemRunId: run.id,
            turnItemTypes: SUBAGENT_RESULT_TURN_ITEM_TYPES,
            providerTurnAttemptIds: run.activeAttemptId === null ? [] : [run.activeAttemptId],
          })
          .pipe(Effect.mapError(failed("Could not read the turn's reply")));
        return {
          ending: "completed" as const,
          detail: "",
          reply: subagentResultForRun(records, run).text,
          ...(run.output === undefined ? {} : { output: run.output.value }),
        };
      }
    }),
    // Another machine counts for itself: its answer comes with the turn's result.
    uses: Effect.fnUntraced(function* (thread, bot) {
      return elsewhere(thread.environment) === undefined
        ? yield* usesOf(ThreadId.make(thread.threadId), bot)
        : { used: [], unused: [] };
    }),
    asked: Effect.fn("WorkflowAgentThreads.asked")(function* (thread, since) {
      const environment = elsewhere(thread.environment);
      if (environment !== undefined) {
        return thread.bot === undefined
          ? { waitedMs: 0, waitingSince: null }
          : yield* linked.asked(thread.threadId, environment);
      }
      const records = yield* threads
        .getThreadRecords(ThreadId.make(thread.threadId), ["runtimeRequests"])
        .pipe(Effect.mapError(failed("Could not read the thread")));
      const now = yield* Clock.currentTimeMillis;
      return waitedFor(records.runtimeRequests, since, now);
    }),
    interrupt: Effect.fn("WorkflowAgentThreads.interrupt")(function* (target, options) {
      const environment = elsewhere(target.environment);
      if (environment !== undefined)
        return yield* linked.interrupt(target.threadId, environment, target.turnId, options);
      const thread = target.threadId;
      const threadId = ThreadId.make(thread);
      const shell = yield* threads
        .getThreadShell(threadId)
        .pipe(Effect.mapError(failed("Could not read the thread")));
      if (shell === null) return "ended" as const;
      const stopped = yield* threads
        .interruptThread({
          projectId: shell.projectId,
          threadId,
          commandId: CommandId.make(
            `workflow:interrupt:${thread}:${target.turnId ?? ""}:${yield* Clock.currentTimeMillis}`,
          ),
          reason: "Its workflow run was cancelled",
          ...(target.turnId === undefined
            ? {}
            : { runId: target.turnId as RunId, followRestart: true }),
        })
        .pipe(Effect.mapError(failed("Could not stop the thread")));
      return stopped.type === "interrupt_requested" ? ("stopped" as const) : ("ended" as const);
    }),
  });
  // Thread launches and sends are user work, not engine bookkeeping, so they are never sampled.
  return WorkflowAgents.of({
    start: Effect.fnUntraced(function* (input) {
      return yield* withoutRoutineSpans(agents.start(input));
    }),
    result: Effect.fnUntraced(function* (turn, options) {
      return yield* withoutRoutineSpans(agents.result(turn, options));
    }),
    uses: agents.uses,
    asked: agents.asked,
    interrupt: Effect.fnUntraced(function* (target, options) {
      return yield* withoutRoutineSpans(agents.interrupt(target, options));
    }),
  });
});

export const layer = Layer.effect(WorkflowAgents, make);
