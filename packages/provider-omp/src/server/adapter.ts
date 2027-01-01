import * as HostProcess from "@yunoo/shared/HostProcess";
import { tokenizeCliArgs } from "@yunoo/shared/cliArgs";
import { readCustomModelEntries } from "@yunoo/shared/model";
import { resolveSelfInvocation, type SelfInvocation } from "@yunoo/shared/nodeRuntime";
import {
  type OrchestrationV2ProviderCapabilities,
  type ProviderApprovalOption,
  ProviderDriverKind,
  type RuntimeMode,
} from "@yunoo/contracts";
import type * as EffectAcpSchema from "@yunoo/effect-acp/compat";
import * as EffectAcpErrors from "@yunoo/effect-acp/errors";
import { extractOmpElicitationForm } from "@yunoo/provider-acp-registry/server/ompAcp";
import * as AcpSessionRuntime from "@yunoo/provider-acp/server/AcpSessionRuntime";
import {
  AcpProviderCapabilitiesV2,
  makeAcpAdapterV2,
  type AcpAdapterV2ExtensionContext,
  type AcpAdapterV2Flavor,
  type AcpAdapterV2RuntimeInput,
} from "@yunoo/provider-acp/server/adapter";
import { makeAcpNativeLoggerFactory } from "@yunoo/provider-acp/server/nativeLogging";
import type { ProviderAdapterV2RuntimePolicy } from "@yunoo/provider-core/server/ProviderAdapter";
import {
  ProviderAdapterDriverCreateError,
  type ProviderAdapterDriver,
  type ProviderAdapterDriverCreateInput,
} from "@yunoo/provider-core/server/adapterDriver";
import { makeProviderFailure } from "@yunoo/provider-core/server/failure";
import type * as IdAllocator from "@yunoo/provider-core/server/IdAllocator";
import {
  mergeProviderInstanceEnvironment,
  withBotSecrets,
} from "@yunoo/provider-core/server/instanceEnvironment";
import type * as McpProviderSessions from "@yunoo/provider-core/server/McpProviderSessions";
import * as ProviderEventLoggers from "@yunoo/provider-core/server/ProviderEventLoggers";
import type * as ProviderHost from "@yunoo/provider-core/server/ProviderHost";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import type * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { OmpSettings } from "../settings.ts";

export const OMP_PROVIDER = ProviderDriverKind.make("omp");
const DEFAULT_OMP_SETTINGS = Schema.decodeSync(OmpSettings)({});

/**
 * omp's own approval mode: Full access is `yolo` (omp still asks what it asks in every mode),
 * anything else `always-ask`. omp has no Auto or Auto-accept edits (`write` also approves writes
 * outside the thread's folders). An approval or sandbox override keeps omp asking, as Kiro does.
 */
export function ompApprovalMode(policy: {
  readonly runtimeMode: RuntimeMode;
  readonly approvalPolicy?: unknown;
  readonly sandboxPolicy?: unknown;
}): "always-ask" | "yolo" {
  return policy.runtimeMode === "full-access" &&
    policy.approvalPolicy === undefined &&
    policy.sandboxPolicy === undefined
    ? "yolo"
    : "always-ask";
}

/**
 * `omp acp` with the approval mode, the user's launch arguments, then a bot's arguments, last so a
 * skill filter in the launch arguments does not widen the bot's. The mode is always passed:
 * without it omp runs `yolo` yet still asks for some calls. Extensions stay on, as in the user's
 * terminal; `--no-extensions` in the launch arguments turns them off.
 */
export function ompAcpArgs(
  launchArgs: string,
  approvalMode: ReturnType<typeof ompApprovalMode>,
  botArgs: ReadonlyArray<string> = [],
): ReadonlyArray<string> {
  return ["acp", "--approval-mode", approvalMode, ...tokenizeCliArgs(launchArgs), ...botArgs];
}

type OmpBot = NonNullable<ProviderAdapterV2RuntimePolicy["bot"]>;

// `--skills` takes comma-separated globs: a name with another character could match more than itself.
const OMP_SKILL_NAME = /^[\w.@:-]+$/;

/**
 * What a bot's task adds to `omp acp`: its instructions appended to the system prompt from a file,
 * only the skills the bot turned on, and the skills of its own folder, which omp does not discover.
 * A bot with no skill on gets `--no-skills`, which still loads the `--skill` folders.
 */
export function ompBotArgs(
  bot: Pick<OmpBot, "skills" | "ownSkillDirs">,
  instructionsFile: string,
): ReadonlyArray<string> {
  const skills = bot.skills.filter((name) => OMP_SKILL_NAME.test(name));
  return [
    "--append-system-prompt",
    instructionsFile,
    ...(skills.length === 0 ? ["--no-skills"] : ["--skills", skills.join(",")]),
    ...bot.ownSkillDirs.flatMap((dir) => ["--skill", dir]),
  ];
}

/**
 * The bot's instructions in a file of the temp folder, out of the thread's folder, that goes when
 * the omp process's scope closes.
 */
export const writeOmpBotInstructions = Effect.fn("writeOmpBotInstructions")(function* (
  bot: Pick<OmpBot, "instructions">,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const file = yield* fileSystem.makeTempFileScoped({ prefix: "yunoo-omp-bot-", suffix: ".md" });
  yield* fileSystem.writeFileString(file, bot.instructions);
  return file;
});

const OmpProviderCapabilitiesV2 = {
  ...AcpProviderCapabilitiesV2,
  // ACP has no per-session approval field, so a new mode relaunches `omp acp` with it between two
  // turns and resumes the same omp session (`relaunchKeyForPolicy`); the yunoo session stays.
  sessions: { ...AcpProviderCapabilitiesV2.sessions, supportsRuntimeModeSwitchInSession: true },
  // `_session/steering` queues the message; omp reads it at its next tool batch or model call.
  turns: {
    ...AcpProviderCapabilitiesV2.turns,
    supportsActiveSteering: true,
    activeSteeringInterruptsTools: false,
    activeSteeringAcceptsAttachments: true,
  },
  // yunoo's MCP tools reach omp through `session/new`; omp names them `xd://mcp__…`.
  tools: { ...AcpProviderCapabilitiesV2.tools, supportsMcpTools: true },
} satisfies OrchestrationV2ProviderCapabilities;

const OMP_STEERING_METHOD = "_session/steering";
const decodeOmpSteeringResult = Schema.decodeUnknownOption(
  Schema.Struct({ outcome: Schema.String }),
);

/**
 * omp answers `injected` when the running turn took the message and `promptRequired` when no
 * prompt owns a turn (it ended meanwhile), so yunoo sends the message as a prompt of its own.
 */
const ompSteering: NonNullable<AcpAdapterV2Flavor["steering"]> = {
  send: (runtime, sessionId, text, images) =>
    runtime
      .request(OMP_STEERING_METHOD, {
        sessionId,
        prompt: [...(text.length > 0 ? [{ type: "text", text }] : []), ...images],
      })
      .pipe(
        Effect.flatMap((result) =>
          Option.exists(
            decodeOmpSteeringResult(result),
            (decoded) => decoded.outcome === "injected",
          )
            ? Effect.undefined
            : Effect.fail(
                new EffectAcpErrors.AcpRequestError({
                  code: -32603,
                  errorMessage: "OhMyPi did not take the steering message.",
                  method: OMP_STEERING_METHOD,
                  data: result,
                }),
              ),
        ),
      ),
};

const OmpCompactionStart = Schema.Struct({ sessionId: Schema.String });
const OmpCompactionEnd = Schema.Struct({
  sessionId: Schema.String,
  aborted: Schema.optional(Schema.Boolean),
  skipped: Schema.optional(Schema.Boolean),
  errorMessage: Schema.optional(Schema.String),
});

/**
 * omp reports its automatic compaction as `_omp/compaction/start` and `_omp/compaction/end`
 * notifications, not ACP `compaction_update`. They are projected as that update, numbered per
 * session, so the thread shows them like any agent's compaction.
 */
function makeOmpCompactionExtensions() {
  const started = new Map<string, number>();
  return (context: AcpAdapterV2ExtensionContext) => {
    const project = (
      sessionId: string,
      compactionId: number,
      status: "in_progress" | "completed" | "failed" | "cancelled",
      error?: string,
    ) =>
      context.projectSessionUpdate({
        sessionId,
        update: {
          sessionUpdate: "compaction_update",
          compactionId: `omp-auto-${compactionId}`,
          status,
          ...(error === undefined ? {} : { error }),
        },
      });
    return Effect.all(
      [
        context.runtime.handleExtNotification(
          "_omp/compaction/start",
          OmpCompactionStart,
          ({ sessionId }) => {
            const compactionId = (started.get(sessionId) ?? 0) + 1;
            started.set(sessionId, compactionId);
            return project(sessionId, compactionId, "in_progress");
          },
        ),
        context.runtime.handleExtNotification("_omp/compaction/end", OmpCompactionEnd, (end) => {
          const compactionId = started.get(end.sessionId) ?? 1;
          started.set(end.sessionId, compactionId);
          const error = end.errorMessage?.trim();
          return error
            ? project(end.sessionId, compactionId, "failed", error)
            : project(
                end.sessionId,
                compactionId,
                end.aborted === true || end.skipped === true ? "cancelled" : "completed",
              );
        }),
      ],
      { discard: true },
    );
  };
}

const APPROVAL_DECISION_BY_KIND = {
  allow_once: "accept",
  // omp names it "Always allow in this session": the grant ends with the omp session.
  allow_always: "acceptForSession",
  reject_once: "decline",
} as const;

/** omp's own approval choices, under omp's labels, plus Cancel so a request can always be refused. */
function ompApprovalOptions(
  request: EffectAcpSchema.RequestPermissionRequest,
): ReadonlyArray<ProviderApprovalOption> {
  const offered: Array<ProviderApprovalOption> = [];
  for (const option of request.options) {
    if (!Object.hasOwn(APPROVAL_DECISION_BY_KIND, option.kind)) continue;
    const decision =
      APPROVAL_DECISION_BY_KIND[option.kind as keyof typeof APPROVAL_DECISION_BY_KIND];
    const label = option.name.trim();
    if (option.optionId.trim().length === 0 || offered.some((o) => o.decision === decision)) {
      continue;
    }
    offered.push({ decision, label: label.length > 0 ? label : decision });
  }
  return [...offered, { decision: "cancel", label: "Cancel" }];
}

/** Output only a running prompt produces: omp sends no turn-start notification of its own. */
function isOmpPromptActivity(update: EffectAcpSchema.SessionUpdate): boolean {
  switch (update.sessionUpdate) {
    case "agent_message_chunk":
    case "agent_thought_chunk":
    case "tool_call":
    case "tool_call_update":
    case "plan":
      return true;
    default:
      return false;
  }
}

/** Covers a slow first model reply; Stop then cancels anyway, which omp also honors early. */
const OMP_CANCEL_HOLD_BOUND = "2 seconds";

const isAcpRequestError = Schema.is(EffectAcpErrors.AcpRequestError);
const isAcpProcessExitedError = Schema.is(EffectAcpErrors.AcpProcessExitedError);
const decodeOmpErrorData = Schema.decodeUnknownOption(
  Schema.Struct({ httpStatus: Schema.optional(Schema.Number) }),
);
const USAGE_LIMIT_TEXT = /usage.?limit|rate.?limit|quota|too many requests/i;
// omp's own wording, e.g. "You have hit your ChatGPT usage limit. Try again in ~158 min."
const RETRY_IN_MINUTES = /try again in ~?(\d{1,5}) ?min/i;
const STDERR_TAIL_LINES = 10;

/**
 * A prompt error from omp is "Provider request failed: <message>" with the HTTP status in its data;
 * a 429 or a quota message is a usage limit. A dead omp shows the end of its stderr.
 */
export function ompPromptFailure(cause: unknown, now: DateTime.Utc = DateTime.nowUnsafe()) {
  if (isAcpProcessExitedError(cause)) {
    const tail = (cause.stderr ?? "").trim().split("\n").slice(-STDERR_TAIL_LINES).join("\n");
    return makeProviderFailure({
      cause,
      message:
        tail.length > 0 ? `OhMyPi stopped unexpectedly.\n${tail}` : "OhMyPi stopped unexpectedly.",
      class: "transport_error",
    });
  }
  if (!isAcpRequestError(cause)) return makeProviderFailure({ cause, class: "provider_error" });
  const httpStatus = Option.getOrUndefined(decodeOmpErrorData(cause.data))?.httpStatus;
  const usageLimit = httpStatus === 429 || USAGE_LIMIT_TEXT.test(cause.errorMessage);
  const minutes = RETRY_IN_MINUTES.exec(cause.errorMessage)?.[1];
  return makeProviderFailure({
    cause,
    message: cause.errorMessage,
    code: String(cause.code),
    class: usageLimit ? "usage_limit" : "provider_error",
    ...(usageLimit && minutes !== undefined
      ? { resetAt: DateTime.formatIso(DateTime.add(now, { minutes: Number(minutes) })) }
      : {}),
  });
}

export interface OmpAdapterV2Options {
  readonly instanceId: Parameters<typeof makeAcpAdapterV2>[0]["instanceId"];
  readonly settings: OmpSettings;
  readonly environment: NodeJS.ProcessEnv;
  readonly selfInvocation: SelfInvocation;
  readonly nativeLogging?: Parameters<typeof makeAcpAdapterV2>[0]["nativeLogging"];
  /** Replaces the `omp acp` launch (tests). omp's session setup still applies. */
  readonly makeRuntime?: AcpAdapterV2Flavor["makeRuntime"];
  /** Fails the session's close when a replayed transcript was not fully consumed (tests). */
  readonly assertComplete?: AcpAdapterV2Flavor["assertComplete"];
  readonly testHooks?: Parameters<typeof makeAcpAdapterV2>[0]["testHooks"];
}

export const makeOmpAcpRuntime =
  (settings: OmpSettings, environment: NodeJS.ProcessEnv, fileSystem: FileSystem.FileSystem) =>
  (
    input: AcpAdapterV2RuntimeInput,
  ): Effect.Effect<
    AcpSessionRuntime.AcpSessionRuntime["Service"],
    EffectAcpErrors.AcpError,
    ChildProcessSpawner.ChildProcessSpawner | SecureRandom.SecureRandom | Scope.Scope
  > =>
    Effect.gen(function* () {
      const { runtimePolicy, processEnvironment, botSecrets, ...runtimeOptions } = input;
      const bot = runtimePolicy.bot;
      const botArgs =
        bot === undefined
          ? []
          : ompBotArgs(
              bot,
              yield* writeOmpBotInstructions(bot).pipe(
                Effect.provideService(FileSystem.FileSystem, fileSystem),
                Effect.mapError(
                  (cause) =>
                    new EffectAcpErrors.AcpSpawnError({ command: settings.binaryPath, cause }),
                ),
              ),
            );
      const context = yield* Layer.build(
        AcpSessionRuntime.layer({
          ...runtimeOptions,
          spawn: {
            command: settings.binaryPath,
            args: [...ompAcpArgs(settings.launchArgs, ompApprovalMode(runtimePolicy), botArgs)],
            cwd: input.cwd,
            env: { ...(yield* withBotSecrets(environment, botSecrets)), ...processEnvironment },
          },
        }),
      );
      return yield* Effect.service(AcpSessionRuntime.AcpSessionRuntime).pipe(
        Effect.provide(context),
      );
    });

export const makeOmpAdapterV2 = Effect.fn("makeOmpAdapterV2")(function* (
  options: OmpAdapterV2Options,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  return yield* makeAcpAdapterV2({
    instanceId: options.instanceId,
    flavor: {
      driver: OMP_PROVIDER,
      runtimeHarness: "OhMyPi",
      capabilities: OmpProviderCapabilitiesV2,
      makeRuntime:
        options.makeRuntime ?? makeOmpAcpRuntime(options.settings, options.environment, fileSystem),
      // A bot's instructions go in omp's system prompt at launch (`--append-system-prompt`).
      launchCarriesBotInstructions: true,
      // `<provider>/<id>` values omp may not list yet; omp checks them on the next prompt.
      customModels: readCustomModelEntries(options.settings.customModels).map(
        (entry) => entry.slug,
      ),
      resumeFailureNotice: `OhMyPi couldn't resume its session; this turn starts a new one with the thread history.`,
      promptFailure: ompPromptFailure,
      extractElicitationForm: extractOmpElicitationForm,
      // omp asks only what its approval mode leaves to the user, so every request reaches the chat.
      permissionDisposition: () => "ask",
      relaunchKeyForPolicy: ompApprovalMode,
      // Reopens the session without replaying it; omp offers `session/resume` beside `session/load`.
      preferResumeSession: true,
      approvalOptions: ompApprovalOptions,
      // omp advertises `/compact` and runs it as a command.
      compactViaAdvertisedCommand: true,
      steering: ompSteering,
      registerExtensions: makeOmpCompactionExtensions(),
      cancelAfterPromptStarts: { isStart: isOmpPromptActivity, bound: OMP_CANCEL_HOLD_BOUND },
      ...(options.assertComplete === undefined ? {} : { assertComplete: options.assertComplete }),
    },
    selfInvocation: options.selfInvocation,
    ...(options.nativeLogging === undefined ? {} : { nativeLogging: options.nativeLogging }),
    ...(options.testHooks === undefined ? {} : { testHooks: options.testHooks }),
  });
});

export type OmpAdapterV2DriverEnv =
  | ChildProcessSpawner.ChildProcessSpawner
  | SecureRandom.SecureRandom
  | FileSystem.FileSystem
  | IdAllocator.IdAllocatorV2
  | Path.Path
  | McpProviderSessions.McpProviderSessions
  | ProviderEventLoggers.ProviderEventLoggers
  | ProviderHost.ProviderHost;

export const OmpAdapterV2Driver: ProviderAdapterDriver<OmpSettings, OmpAdapterV2DriverEnv> = {
  driverKind: OMP_PROVIDER,
  configSchema: OmpSettings,
  defaultConfig: (): OmpSettings => DEFAULT_OMP_SETTINGS,
  create: Effect.fn("OmpAdapterV2Driver.create")(
    function* (input: ProviderAdapterDriverCreateInput<OmpSettings>) {
      const selfInvocation = yield* resolveSelfInvocation();
      const providerEventLoggers = yield* ProviderEventLoggers.ProviderEventLoggers;
      const makeNativeLogger = yield* makeAcpNativeLoggerFactory();
      return yield* makeOmpAdapterV2({
        instanceId: input.instanceId,
        settings: { ...input.config, enabled: input.enabled },
        environment: yield* mergeProviderInstanceEnvironment(
          input.environment,
          yield* HostProcess.Environment,
        ),
        selfInvocation,
        nativeLogging: (threadId) =>
          makeNativeLogger({
            nativeEventLogger: providerEventLoggers.native,
            provider: OMP_PROVIDER,
            threadId,
          }),
      });
    },
    (effect, input) =>
      effect.pipe(
        Effect.mapError(
          (cause) =>
            new ProviderAdapterDriverCreateError({
              driver: OMP_PROVIDER,
              instanceId: input.instanceId,
              detail: "Failed to create OhMyPi ACP adapter.",
              cause,
            }),
        ),
      ),
  ),
};
