import {
  type ModelSelection,
  type OrchestrationV2ThreadLaunchWorkspaceStrategy,
  OrchestratorMcpBotUsage,
  type ProviderInteractionMode,
  type RuntimeMode,
} from "@yunoo/contracts";
import { isWindowsDrivePath } from "@yunoo/shared/path";
import * as Context from "effect/Context";
import type * as Duration from "effect/Duration";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { IssueAddress } from "./WorkflowForge.ts";

/** Why a thread on a linked machine was not continued: it is gone, or had another turn since. */
export const CannotContinue = Schema.Struct({
  why: Schema.Literals(["gone", "moved"]),
  /** The machine's name. */
  machine: Schema.String,
});

export class WorkflowAgentError extends Schema.TaggedError<WorkflowAgentError>()(
  "WorkflowAgentError",
  {
    reason: Schema.String,
    final: Schema.optional(Schema.Boolean),
    /** The linked machine that did not confirm a stop. */
    machine: Schema.optional(Schema.String),
    /** Something was left at work, which may be a person's: they have to look there. */
    notAsked: Schema.optional(Schema.Boolean),
    /** The linked machine an earlier try of this start may have reached: it was not sent again. */
    maybeStartedOn: Schema.optional(Schema.String),
    /** The linked machine that was off at the last try. */
    away: Schema.optional(Schema.String),
    cannotContinue: Schema.optional(CannotContinue),
  },
) {
  override get message(): string {
    return this.reason;
  }
}

export interface AgentModel {
  readonly instanceId: string;
  readonly model: string;
  /** The model's own options, such as reasoning effort, as `{ id, value }` pairs. */
  readonly options?: ModelSelection["options"];
}

/** How a new thread starts, as `yunoo_thread_launch` takes it. Unset fields follow the project. */
export interface AgentLaunch {
  /** Where its files are: the project's checkout by default, or a worktree of its own. */
  readonly workspace?: OrchestrationV2ThreadLaunchWorkspaceStrategy | undefined;
  readonly runtimeMode?: RuntimeMode | undefined;
  readonly interactionMode?: ProviderInteractionMode | undefined;
}

/** A start sent to a linked machine, noted before it leaves: its answer may never come. */
const Sent = Schema.Struct({
  /** The id the machine knows the start by. */
  request: Schema.String,
  /** The thread it continues; null for one that makes its own. */
  thread: Schema.NullOr(Schema.String),
  environment: Schema.String,
  /** The machine's name. */
  machine: Schema.String,
  /** The link it left over, by when that was made. */
  linkedAt: Schema.String,
  /** Who the machine knew this environment as; null when it knew no key of it. */
  requesterId: Schema.NullOr(Schema.String),
  /** Its turn is known. */
  answered: Schema.optional(Schema.Boolean),
  /** Made up for a start from before these were noted: `linkedAt` is when its run started. */
  isGuessed: Schema.optional(Schema.Boolean),
  /** The start refused because this one may be at work. A later one, once resumed, may go instead. */
  toldBy: Schema.optional(Schema.String),
});
export const AgentSent = Schema.Struct({
  ...Sent.fields,
  /** Those of the same step it went after, still without an answer: each may be at work too. */
  earlier: Schema.optional(Schema.Array(Sent)),
  /** Its run was cancelled and it stopped, while one of `earlier` may still be at work. */
  stopped: Schema.optional(Schema.Boolean),
});
export type AgentSent = typeof AgentSent.Type;

export const AgentTurn = Schema.Struct({
  threadId: Schema.String,
  turnId: Schema.String,
  /** The linked environment the thread is in. Absent for this one. */
  environment: Schema.optional(Schema.String),
  /** When it started, or was to start with `away`. A step's time limit counts from its first turn. */
  startedAt: Schema.optional(Schema.Number),
  /** The bot whose task the thread is, on the linked machine it lives on. */
  bot: Schema.optional(Schema.String),
  /**
   * The name of the bot's machine, which is off: no turn is known to have started, and the start is
   * asked for again once it answers. `turnId` then names a start sent whose answer never came.
   */
  away: Schema.optional(Schema.String),
  /** Why no turn was started, for a step that takes that as an answer. The ids are then empty. */
  failed: Schema.optional(Schema.String),
  /** With `failed`: the machine on which the agent may be at work all the same. */
  maybeStartedOn: Schema.optional(Schema.String),
  /** With `failed`: its thread could not be continued. */
  cannotContinue: Schema.optional(CannotContinue),
});
export type AgentTurn = typeof AgentTurn.Type;

export const AgentResult = Schema.Struct({
  /**
   * How the turn ended. `stopped` is someone ending it on purpose, which is not a reason to try
   * again; `failed` is the turn dying underneath the agent.
   */
  ending: Schema.Literals(["completed", "failed", "stopped"]),
  detail: Schema.String,
  reply: Schema.String,
  /** What the agent submitted against the output schema, when it did. */
  output: Schema.optional(Schema.Json),
  /** What a bot on a linked machine used, as that machine counted it. */
  usage: Schema.optional(OrchestratorMcpBotUsage),
  /** A restart of its linked machine cut the turn, and that machine did not take it up again. */
  cut: Schema.optional(
    Schema.Struct({
      machine: Schema.String,
      /** The last turn of the job: its thread is continued only while no other came after it. */
      turnId: Schema.String,
      /** When that was known, in epoch milliseconds. */
      at: Schema.Number,
    }),
  ),
});
export type AgentResult = typeof AgentResult.Type;

/** What a continued thread says to options that only shape a new one. */
export const launchOnContinue = new WorkflowAgentError({
  reason:
    "`workspace`, `runtimeMode` and `interactionMode` shape a new thread. A continued `thread` keeps how it started.",
});

/** A project named by its folder instead of its id. */
export const isProjectPath = (project: string) =>
  project.startsWith("/") || isWindowsDrivePath(project);

/** Where agent steps run. The server implements it with threads; tests stand in for it. */
export class WorkflowAgents extends Context.Service<
  WorkflowAgents,
  {
    /** Start a turn. The same `key` is the same turn, however often it is asked for. */
    readonly start: (input: {
      readonly key: string;
      /** The run and step this turn is for, which a new thread is marked with. */
      readonly origin: { readonly runId: string; readonly workflow: string; readonly step: string };
      readonly title: string;
      readonly prompt: string;
      readonly outputSchema: Readonly<Record<string, Schema.Json>> | undefined;
      readonly model: AgentModel | undefined;
      /** The project a new thread is made in: its id, or its folder. Not needed to continue `thread`. */
      readonly project: string | undefined;
      /** The linked environment to run in. Absent for this one. */
      readonly environment: string | undefined;
      /** Continue this thread instead of starting one. */
      readonly thread: string | undefined;
      /** With `thread`, on a linked machine: only while this is still that thread's last turn. */
      readonly after?: string | undefined;
      /** An issue the thread is about, which it is linked to. */
      readonly issue?: IssueAddress | undefined;
      /** How a new thread starts. Refused with `thread`, which keeps how it started. */
      readonly launch?: AgentLaunch | undefined;
      /**
       * The bot whose task a new thread is: its model, effort and permissions, read at each start;
       * `launch.runtimeMode` can only narrow them. With `thread`, that thread's bot.
       */
      readonly bot?: string | undefined;
      /** Remembers what is sent to a linked machine, past a restart of this server. */
      readonly sent?:
        | {
            /**
             * Notes a start about to leave. Gives back an earlier one that has no answer yet, of
             * this request or another, and then notes nothing unless it goes `instead` of it.
             */
            readonly note: (
              sent: AgentSent,
              instead?: boolean,
            ) => Effect.Effect<AgentSent | undefined>;
            /** The machine turned the start down: it did nothing there. */
            readonly forget: (request: string) => Effect.Effect<void>;
          }
        | undefined;
    }) => Effect.Effect<AgentTurn, WorkflowAgentError>;
    /**
     * The apps and skills a bot's thread used, counted from what happened in it, and those of
     * the bot it did not use.
     */
    readonly uses: (
      thread: { readonly threadId: string; readonly environment?: string | undefined },
      bot: string,
    ) => Effect.Effect<OrchestratorMcpBotUsage, WorkflowAgentError>;
    /**
     * How long the thread has waited for a person since `since` (epoch milliseconds), for an
     * approval or an answer, two asked together counting once; and, while it still waits, since
     * when nobody has answered: its last answer or its latest question. `away` names the thread's
     * machine when it is off and the thread is a bot's: its step waits for the machine.
     */
    readonly asked: (
      thread: {
        readonly threadId: string;
        readonly environment?: string | undefined;
        readonly bot?: string | undefined;
      },
      since: number,
    ) => Effect.Effect<
      {
        readonly waitedMs: number;
        readonly waitingSince: number | null;
        readonly away?: string | undefined;
      },
      WorkflowAgentError
    >;
    /**
     * Wait for the turn to end and return what it produced. With `quiet`, a turn that ended
     * without the output it owes is waited past: its agent may be waiting to be woken, and
     * submits from a later turn. Only once the thread has done nothing for `quiet` is the turn
     * returned without output.
     */
    readonly result: (
      turn: AgentTurn,
      options?: { readonly quiet?: Duration.Duration | undefined },
    ) => Effect.Effect<AgentResult, WorkflowAgentError>;
    /**
     * Stop the turn, when its run is cancelled. `ended` when there was nothing to stop: the turn
     * had already ended. On a linked machine, only a turn or a thread this run started is stopped,
     * with the tasks it delegated, and one that a person wrote in is left alone, which is `notAsked`.
     */
    readonly interrupt: (
      thread: {
        readonly threadId: string;
        readonly environment?: string | undefined;
        /** The step's own turn. With it, a turn of someone else's on the same thread is left alone. */
        readonly turnId?: string | undefined;
        /** How its last start left for a linked machine. */
        readonly sent?: AgentSent | undefined;
      },
      options?: {
        readonly once?: boolean;
        /**
         * Asked for after the cancel, maybe long after: a linked machine too old to tell whether a
         * person wrote in the turn is then not asked, which is `notAsked`.
         */
        readonly late?: boolean;
      },
    ) => Effect.Effect<"stopped" | "ended", WorkflowAgentError>;
  }
>()("yunoo/workflows/WorkflowAgents") {}
