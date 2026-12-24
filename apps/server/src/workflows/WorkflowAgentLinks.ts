// Agent steps in a linked environment: the same three operations, as that environment's yunoo tools.
import {
  type EnvironmentId,
  OrchestratorMcpFailure,
  OrchestratorMcpThreadInterruptResult,
  OrchestratorMcpThreadReadResult,
  OrchestratorMcpThreadSendResult,
  OrchestratorMcpThreadWaitResult,
} from "@yunoo/contracts";
import {
  fileBasename,
  isWindowsDrivePath,
  normalizeProjectPathForComparison,
} from "@yunoo/shared/path";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schedule from "effect/Schedule";
import type * as Schema from "effect/Schema";

import { ProjectToolkit } from "../mcp/toolkits/project/tools.ts";
import * as PeerLinks from "../peer/PeerLinks.ts";
import * as PeerMcpClient from "../peer/PeerMcpClient.ts";
import {
  type AgentResult,
  type AgentTurn,
  isProjectPath,
  launchOnContinue,
  WorkflowAgentError,
  type WorkflowAgents,
} from "./WorkflowAgents.ts";

// A run acts for whoever owns this environment, not for an agent with modes of its own, so the
// only ceiling on what it starts there is the access the link was paired with.
const LIMITS = { runtimeMode: "full-access", interactionMode: "default" } as const;

// Proxies like Cloudflare drop a request that is idle for about 100 s, so a wait goes out in pieces.
const WAIT_PIECE = Duration.seconds(50);

// How often a machine that is off is asked again.
const AWAY_CHECK = Duration.seconds(30);

/** The link is gone or the thread is: asking again cannot help. */
const isFinal = (error: OrchestratorMcpFailure) =>
  error.code === "capability_denied" ||
  error.code === "thread_not_found" ||
  error.code === "run_not_found" ||
  error.code === "invalid_request";

// The other machine asleep or a dropped route is worth a few more tries before the run pauses.
const retried = {
  schedule: Schedule.exponential("2 seconds"),
  times: 5,
  while: (error: OrchestratorMcpFailure) => !isFinal(error),
};

type Service = WorkflowAgents["Service"];

export const make = Effect.gen(function* () {
  const peers = yield* PeerMcpClient.PeerMcpClient;
  const links = yield* PeerLinks.PeerLinks;

  const callPeer = <S extends Schema.Decoder<unknown>>(
    environment: string,
    tool: string,
    success: S,
    args: Record<string, unknown>,
  ) =>
    peers.call({
      environmentId: environment as EnvironmentId,
      tool,
      arguments: args,
      limits: LIMITS,
      workflowEngine: true,
      success,
    });

  const refused = (environment: string, tool: string, error: OrchestratorMcpFailure) =>
    `Environment ${environment} refused ${tool}: ${error.message}`;

  /** The machine's name while it does not answer; undefined when it does, or its link is gone. */
  const away = (environment: string) =>
    links.resolve(environment as EnvironmentId).pipe(
      Effect.as(undefined),
      Effect.catch((error) =>
        error.reason !== "unreachable"
          ? Effect.undefined
          : links.get(environment as EnvironmentId).pipe(
              Effect.map((link) => (Option.isSome(link) ? link.value.label : environment)),
              Effect.orElseSucceed(() => environment),
            ),
      ),
    );

  const call = <S extends Schema.Decoder<unknown>>(
    environment: string,
    tool: string,
    success: S,
    args: Record<string, unknown>,
    /** A machine that is off: a few more tries, tries until it is back, or none. */
    whenOff: "retry" | "outlast" | "leave" = "retry",
  ) =>
    callPeer(environment, tool, success, args).pipe(
      Effect.retry({
        ...retried,
        while: (error) =>
          whenOff === "leave" && !isFinal(error)
            ? Effect.map(away(environment), (machine) => machine === undefined)
            : !isFinal(error),
      }),
      Effect.retry({
        schedule: Schedule.spaced(AWAY_CHECK),
        while: (error) =>
          whenOff === "outlast" && !isFinal(error)
            ? Effect.map(away(environment), (machine) => machine !== undefined)
            : false,
      }),
      Effect.mapError(
        (error) => new WorkflowAgentError({ reason: refused(environment, tool, error) }),
      ),
    );

  const listed = Effect.fn("WorkflowAgentLinks.listed")(function* (
    environment: string,
    path: string,
  ) {
    const target = normalizeProjectPathForComparison(path);
    let cursor: number | null = 0;
    while (cursor !== null) {
      const page: Schema.Schema.Type<typeof ProjectToolkit.tools.yunoo_project_list.successSchema> =
        yield* call(
          environment,
          "yunoo_project_list",
          ProjectToolkit.tools.yunoo_project_list.successSchema,
          { cursor, limit: 100 },
        );
      const found = page.projects.find(
        (project) => normalizeProjectPathForComparison(project.workspaceRoot) === target,
      );
      if (found !== undefined) return found.id;
      cursor = page.nextCursor;
    }
    return undefined;
  });

  /**
   * The project at a folder there. A machine made for one run has the folder and no project yet,
   * so a folder that is not one is registered. Two steps may do that at once; the one that is
   * refused finds the other's.
   */
  const projectAt = Effect.fn("WorkflowAgentLinks.projectAt")(function* (
    environment: string,
    path: string,
  ) {
    const known = yield* listed(environment, path);
    if (known !== undefined) return known;
    const title = isWindowsDrivePath(path)
      ? fileBasename(path)
      : (path.split("/").findLast((part) => part.length > 0) ?? path);
    const created = yield* call(
      environment,
      "yunoo_project_create",
      ProjectToolkit.tools.yunoo_project_create.successSchema,
      { title, workspaceRoot: path },
    ).pipe(Effect.result);
    if (Result.isSuccess(created)) return created.success.id;
    return (yield* listed(environment, path)) ?? (yield* created.failure);
  });

  /** The whole text of the run's last assistant message. */
  const reply = Effect.fn("WorkflowAgentLinks.reply")(function* (
    turn: AgentTurn,
    environment: string,
  ) {
    const whenOff = turn.bot === undefined ? "retry" : "outlast";
    let last: OrchestratorMcpThreadReadResult["items"][number] | undefined;
    let cursor: { beforePosition?: number; afterPosition?: number } = {};
    while (true) {
      const read = yield* call(
        environment,
        "yunoo_thread_read",
        OrchestratorMcpThreadReadResult,
        { threadId: turn.threadId, view: "messages", limit: 100, ...cursor },
        whenOff,
      );
      last =
        read.items.findLast(
          (item) => item.type === "assistant_message" && item.runId === turn.turnId,
        ) ?? last;
      const { earlierPosition, nextPosition, hasMore } = read;
      // Backward pages are chronological too, and hasMore points toward newer items.
      if (cursor.afterPosition === undefined && earlierPosition != null) {
        if (last !== undefined || earlierPosition >= (cursor.beforePosition ?? Infinity)) break;
        cursor = { beforePosition: earlierPosition };
        continue;
      }
      if (
        cursor.beforePosition !== undefined ||
        !hasMore ||
        nextPosition === null ||
        nextPosition <= (cursor.afterPosition ?? -1)
      )
        break;
      cursor = { afterPosition: nextPosition };
    }
    if (last === undefined) return "";
    let text = last.text ?? "";
    let textOffset = last.textTruncated ? (last.nextTextOffset ?? null) : null;
    while (textOffset !== null) {
      const rest = yield* call(
        environment,
        "yunoo_thread_read",
        OrchestratorMcpThreadReadResult,
        {
          threadId: turn.threadId,
          itemId: last.itemId,
          textOffset,
          maxCharsPerItem: 50_000,
          runLimit: 1,
        },
        whenOff,
      );
      const part = rest.items[0];
      if (part === undefined) break;
      text += part.text ?? "";
      textOffset = part.textTruncated ? (part.nextTextOffset ?? null) : null;
    }
    return text;
  });

  const begin = Effect.fn("WorkflowAgentLinks.begin")(function* (
    input: Parameters<Service["start"]>[0],
    environment: string,
    requestId: string,
    here: EnvironmentId,
  ) {
    if (!(yield* links.enabled)) {
      return yield* new WorkflowAgentError({
        reason:
          "Linked environments is off on this machine, so an agent step cannot run in another one. Turn it on in Settings → Labs.",
      });
    }
    const whenOff = input.bot === undefined ? "retry" : "leave";
    const outputSchema =
      input.outputSchema === undefined ? {} : { outputSchema: input.outputSchema };
    if (input.thread !== undefined) {
      if (input.launch !== undefined) return yield* launchOnContinue;
      const sent = yield* call(
        environment,
        "yunoo_thread_send",
        OrchestratorMcpThreadSendResult,
        {
          threadId: input.thread,
          message: input.prompt,
          mode: "queue",
          ...outputSchema,
          clientRequestId: requestId,
        },
        whenOff,
      );
      return { threadId: sent.threadId, turnId: sent.runId, environment };
    }
    if (input.project === undefined && input.bot === undefined) {
      return yield* new WorkflowAgentError({
        reason: "An agent step needs a `project` to start in, or a `thread` to continue.",
      });
    }
    // A bot works where a person there put it: its folder is looked up, never registered.
    const projectId =
      input.project === undefined || !isProjectPath(input.project)
        ? input.project
        : yield* input.bot === undefined
            ? projectAt(environment, input.project)
            : listed(environment, input.project);
    if (projectId === undefined && input.project !== undefined) {
      return yield* new WorkflowAgentError({
        reason: `No project is registered at ${input.project} on that machine.`,
      });
    }
    const launched = yield* call(
      environment,
      "yunoo_thread_launch",
      ProjectToolkit.tools.yunoo_thread_launch.successSchema,
      {
        ...(projectId === undefined ? {} : { projectId }),
        ...(input.bot === undefined ? {} : { botId: input.bot }),
        title: input.title,
        ...(input.model === undefined ? {} : { modelSelection: input.model }),
        ...(input.launch?.runtimeMode === undefined
          ? {}
          : { runtimeMode: input.launch.runtimeMode }),
        ...(input.launch?.interactionMode === undefined
          ? {}
          : { interactionMode: input.launch.interactionMode }),
        ...(input.launch?.workspace === undefined
          ? {}
          : { workspaceStrategy: input.launch.workspace }),
        message: input.prompt,
        ...outputSchema,
        clientRequestId: requestId,
        // The thread there says which run it is a step of, and where that run lives.
        workflowRun: { environmentId: here, ...input.origin },
      },
      whenOff,
    );
    if (launched.runId === null) {
      return yield* new WorkflowAgentError({
        reason: `Thread ${launched.threadId} in ${environment} started without a turn for its first message.`,
      });
    }
    return { threadId: launched.threadId, turnId: launched.runId, environment };
  });

  /** As `begin`. A bot's machine that is off is an answer, not a failure: the step waits for it. */
  const start = Effect.fn("WorkflowAgentLinks.start")(function* (
    ...args: Parameters<typeof begin>
  ): Effect.fn.Return<AgentTurn, WorkflowAgentError> {
    const [input, environment, requestId] = args;
    const { bot } = input;
    if (bot === undefined || !(yield* links.enabled)) return yield* begin(...args);
    const off = (machine: string, turnId: string): AgentTurn => ({
      threadId: input.thread ?? "",
      turnId,
      environment,
      bot,
      away: machine,
    });
    const peer = yield* links.resolve(environment as EnvironmentId).pipe(Effect.result);
    if (Result.isFailure(peer)) {
      const machine = yield* away(environment);
      if (machine !== undefined) return off(machine, "");
      return yield* new WorkflowAgentError({ reason: peer.failure.message });
    }
    if (peer.success.capabilities.linkedBotThreads !== true) {
      const { label } = peer.success.link;
      return yield* new WorkflowAgentError({
        reason: `Update Yunoo on ${label}: its version cannot give a step to one of its bots yet.`,
      });
    }
    return yield* begin(...args).pipe(
      Effect.map((turn): AgentTurn => ({ ...turn, bot })),
      Effect.catch((error) =>
        Effect.flatMap(away(environment), (machine) =>
          machine === undefined ? Effect.fail(error) : Effect.succeed(off(machine, requestId)),
        ),
      ),
    );
  });

  /** What `asked` answers for a bot's thread there, and whether its machine is off. */
  const asked = Effect.fn("WorkflowAgentLinks.asked")(function* (
    threadId: string,
    environment: string,
  ) {
    const waited =
      threadId === ""
        ? undefined
        : yield* callPeer(environment, "yunoo_thread_wait", OrchestratorMcpThreadWaitResult, {
            threadId,
            timeoutMs: 1,
          }).pipe(Effect.result);
    if (waited !== undefined && Result.isSuccess(waited)) {
      const { waitedMs = 0, waitingMs = null } = waited.success.workflowStep ?? {};
      const now = yield* Clock.currentTimeMillis;
      // A duration, so a clock that differs between the two machines changes nothing.
      return { waitedMs, waitingSince: waitingMs === null ? null : now - waitingMs };
    }
    const machine = yield* away(environment);
    if (machine === undefined && waited !== undefined) {
      return yield* new WorkflowAgentError({
        reason: refused(environment, "yunoo_thread_wait", waited.failure),
      });
    }
    return { waitedMs: 0, waitingSince: null, away: machine };
  });

  const result = Effect.fn("WorkflowAgentLinks.result")(function* (
    turn: AgentTurn,
    environment: string,
    options?: { readonly quiet?: Duration.Duration | undefined },
  ): Effect.fn.Return<AgentResult, WorkflowAgentError> {
    const whenOff = turn.bot === undefined ? "retry" : "outlast";
    const ended = new Set(["completed", "failed", "interrupted", "cancelled", "rolled_back"]);
    /** The result a later turn submits, or nothing once the thread has been quiet. */
    const owed = Effect.fn("WorkflowAgentLinks.owed")(function* (
      turnId: string,
      quiet: Duration.Duration,
    ) {
      let left = Duration.toMillis(quiet);
      // The newest turn already seen to end without the result, so quiet is not restarted by it.
      let counted = turnId;
      while (true) {
        const piece = Math.min(left, Duration.toMillis(WAIT_PIECE));
        const waited = yield* call(
          environment,
          "yunoo_thread_wait",
          OrchestratorMcpThreadWaitResult,
          {
            threadId: turn.threadId,
            runId: turnId,
            untilOutput: true,
            timeoutMs: piece,
          },
          whenOff,
        );
        if (waited.output !== undefined) return Option.some(waited.output);
        // An environment that does not know `untilOutput` answers at once: nothing to wait on.
        if (!waited.timedOut) return Option.none<Schema.Json>();
        left -= piece;
        if (left > 0) continue;
        const read = yield* call(
          environment,
          "yunoo_thread_read",
          OrchestratorMcpThreadReadResult,
          {
            threadId: turn.threadId,
            limit: 1,
            runLimit: 1,
          },
          whenOff,
        );
        const latest = read.recentRuns[0];
        if (latest === undefined || latest.runId === counted) return Option.none<Schema.Json>();
        // Quiet is counted from the thread's last turn: one under way, or one not yet counted.
        if (ended.has(latest.status)) counted = latest.runId;
        left = Duration.toMillis(quiet);
      }
    });
    while (true) {
      const waited = yield* call(
        environment,
        "yunoo_thread_wait",
        OrchestratorMcpThreadWaitResult,
        {
          threadId: turn.threadId,
          runId: turn.turnId,
          timeoutMs: Duration.toMillis(WAIT_PIECE),
        },
        whenOff,
      );
      if (waited.timedOut) continue;
      // The wait follows restart continuations, so the run it names may be a later one.
      const turnId = waited.runId ?? turn.turnId;
      const read = yield* call(
        environment,
        "yunoo_thread_read",
        OrchestratorMcpThreadReadResult,
        { threadId: turn.threadId, limit: 1, runLimit: 50 },
        whenOff,
      );
      // The read lists only the newest runs; an older turn's status is the one the wait gave.
      const status = read.recentRuns.find((run) => run.runId === turnId)?.status ?? waited.status;
      if (status === "completed") {
        const output =
          waited.output !== undefined || options?.quiet === undefined
            ? Option.fromUndefinedOr(waited.output)
            : yield* owed(turnId, options.quiet);
        return {
          ending: "completed",
          detail: "",
          reply: yield* reply({ ...turn, turnId }, environment),
          ...(Option.isNone(output) ? {} : { output: output.value }),
          ...(turn.bot === undefined || waited.workflowStep?.usage === undefined
            ? {}
            : { usage: waited.workflowStep.usage }),
        };
      }
      if (
        status === "failed" ||
        status === "interrupted" ||
        status === "cancelled" ||
        status === "rolled_back"
      ) {
        const why = turn.bot === undefined ? undefined : waited.workflowStep?.stopReason;
        return {
          ending: status === "failed" ? "failed" : "stopped",
          detail: why ?? status,
          reply: "",
        };
      }
      // The wait answered for a turn that has not ended. Asking again at once would spin.
      yield* Effect.sleep("5 seconds");
    }
  });

  const interrupt = (
    threadId: string,
    environment: string,
    runId?: string,
    options?: Parameters<Service["interrupt"]>[1],
  ) => {
    const tool = "yunoo_thread_interrupt";
    const request = callPeer(environment, tool, OrchestratorMcpThreadInterruptResult, {
      ...(threadId === "" && runId !== undefined
        ? // A start whose answer never came: only its request names the thread it may have made.
          { threadId: runId, launchRequestId: runId, stop: true }
        : { threadId, ...(runId === undefined ? {} : { runId }) }),
      reason: "Its workflow run was cancelled",
    });
    return (options?.once ? request : request.pipe(Effect.retry(retried))).pipe(
      Effect.map((stopped): "stopped" | "ended" =>
        stopped.status === "interrupt_requested" ? "stopped" : "ended",
      ),
      Effect.catch((error) =>
        error.code === "thread_not_found" || error.code === "run_not_found"
          ? Effect.succeed("ended" as const)
          : Effect.fail(
              new WorkflowAgentError({
                reason: refused(environment, tool, error),
                final: isFinal(error),
              }),
            ),
      ),
    );
  };

  return { start, asked, result, interrupt };
});
