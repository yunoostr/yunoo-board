// Agent steps in a linked environment: the same three operations, as that environment's yunoo tools.
import {
  type EnvironmentId,
  OrchestratorMcpFailure,
  OrchestratorMcpThreadInterruptResult,
  OrchestratorMcpThreadReadResult,
  OrchestratorMcpThreadSendResult,
  OrchestratorMcpThreadWaitResult,
  RunId,
} from "@yunoo/contracts";
import { derive } from "@yunoo/provider-core/server/IdAllocator";
import {
  fileBasename,
  isWindowsDrivePath,
  normalizeProjectPathForComparison,
} from "@yunoo/shared/path";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schedule from "effect/Schedule";
import type * as Schema from "effect/Schema";

import { SERVER_RECOVERY_SIGNAL } from "../orchestration-v2/RestartBackgroundNote.ts";
import { ProjectToolkit } from "../mcp/toolkits/project/tools.ts";
import * as PeerLinks from "../peer/PeerLinks.ts";
import * as PeerMcpClient from "../peer/PeerMcpClient.ts";
import {
  type AgentResult,
  type AgentSent,
  type AgentTurn,
  type CannotContinue,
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
  error.code === "runtime_mode_escalation_denied" ||
  error.code === "thread_not_found" ||
  error.code === "run_not_found" ||
  error.code === "invalid_request";

const isGone = (error: OrchestratorMcpFailure) =>
  error.code === "thread_not_found" || error.code === "run_not_found";

/** A machine that refused a stop is asked again after this, or as soon as its link is made again. */
const REFUSED_STOP_AGAIN_MS = Duration.toMillis(Duration.hours(1));

/** Whether what was `sent` can be found over `link`: the machine knows both as one requester. */
const isSameRequester = (sent: AgentSent, link: PeerMcpClient.UsedLink) =>
  sent.isGuessed === true
    ? link.linkedAt <= sent.linkedAt
    : link.linkedAt === sent.linkedAt ||
      (sent.requesterId !== null && link.requesterId === sent.requesterId);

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
    onSending?: (link: PeerMcpClient.UsedLink) => Effect.Effect<void, OrchestratorMcpFailure>,
  ) =>
    peers.call({
      environmentId: environment as EnvironmentId,
      tool,
      arguments: args,
      limits: LIMITS,
      workflowEngine: true,
      ...(onSending === undefined ? {} : { onSending }),
      success,
    });

  const refused = (environment: string, tool: string, error: OrchestratorMcpFailure) =>
    `Environment ${environment} refused ${tool}: ${error.message}`;

  const linkOf = (environment: string) =>
    links.get(environment as EnvironmentId).pipe(
      Effect.map(Option.getOrUndefined),
      Effect.orElseSucceed(() => undefined),
    );

  /** The machine's name while it does not answer; undefined when it does, or its link is gone. */
  const away = (environment: string) =>
    links.resolve(environment as EnvironmentId).pipe(
      Effect.as(undefined),
      Effect.catch((error) =>
        error.reason !== "unreachable" ? Effect.undefined : labelOf(environment),
      ),
    );

  const labelOf = (environment: string) =>
    Effect.map(linkOf(environment), (link) => link?.label ?? environment);

  /** A machine that is off: a few more tries, tries until it is back, or none. */
  type WhenOff = "retry" | "outlast" | "leave";
  const insisted = <A>(
    environment: string,
    tool: string,
    whenOff: WhenOff,
    request: Effect.Effect<A, OrchestratorMcpFailure>,
  ) =>
    Effect.suspend(() => {
      let off: string | undefined;
      const tried = request.pipe(
        Effect.retry({
          ...retried,
          while: (error) =>
            whenOff === "leave" && !isFinal(error)
              ? Effect.map(away(environment), (machine) => (off = machine) === undefined)
              : !isFinal(error),
        }),
      );
      // One back between a try and this look gets its tries again, not a failed step.
      const outlasting = (wasOff: boolean): Effect.Effect<A, OrchestratorMcpFailure> =>
        Effect.catchIf(
          tried,
          (error) => !isFinal(error),
          (error) =>
            Effect.flatMap(away(environment), (machine) =>
              machine !== undefined
                ? Effect.andThen(Effect.sleep(AWAY_CHECK), outlasting(true))
                : wasOff
                  ? outlasting(false)
                  : Effect.fail(error),
            ),
        );
      return (whenOff === "outlast" ? outlasting(true) : tried).pipe(
        Effect.mapError(
          (error) =>
            new WorkflowAgentError({ reason: refused(environment, tool, error), away: off }),
        ),
      );
    });
  const call = <S extends Schema.Decoder<unknown>>(
    environment: string,
    tool: string,
    success: S,
    args: Record<string, unknown>,
    whenOff: WhenOff = "retry",
  ) => insisted(environment, tool, whenOff, callPeer(environment, tool, success, args));

  /**
   * As `call`, for what starts a turn. Each try is noted before it leaves. Over another link, on
   * which the machine does not know this environment again, the same request would start a second
   * turn: it is not sent, and its step says so. A person who then resumes it allows another, under
   * a request of its own, but one the machine can find by now is asked for again instead.
   */
  const startCall = Effect.fn("WorkflowAgentLinks.startCall")(<S extends Schema.Decoder<unknown>>(
    input: Parameters<Service["start"]>[0],
    environment: string,
    requestId: string,
    tool: string,
    success: S,
    args: Record<string, unknown>,
    whenOff: WhenOff,
  ) => {
    let maybeStartedOn: string | undefined;
    let cannotContinue: typeof CannotContinue.Type | undefined;
    let asked = requestId;
    /** Fails when its thread is gone; says whether another turn came after the one to follow. */
    const hasMoved = Effect.fnUntraced(function* (machine: string) {
      const { after, thread: threadId } = input;
      if (after === undefined || threadId === undefined) return false;
      const args = { threadId, limit: 1, runLimit: 1 };
      const { recentRuns } = yield* callPeer(
        environment,
        "yunoo_thread_read",
        OrchestratorMcpThreadReadResult,
        args,
      ).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => {
            if (isGone(error)) cannotContinue = { why: "gone", machine };
          }),
        ),
      );
      return recentRuns[0]?.runId !== after;
    });
    const request: Effect.Effect<S["Type"], OrchestratorMcpFailure> = Effect.suspend(() => {
      let isFirst = false;
      let isFound = false;
      const onSending = Effect.fnUntraced(function* (link: PeerMcpClient.UsedLink) {
        const { sent } = input;
        if (sent === undefined) return;
        const sending: AgentSent = {
          request: asked,
          thread: input.thread ?? null,
          environment,
          machine: link.label,
          linkedAt: link.linkedAt,
          requesterId: link.requesterId,
        };
        const moved = yield* hasMoved(link.label);
        // Only of one not sent yet: the turn that came after may be the one it started.
        const orMoved = Effect.suspend(() => {
          if (!moved) return Effect.void;
          cannotContinue = { why: "moved", machine: link.label };
          return Effect.fail(
            new OrchestratorMcpFailure({
              code: "invalid_request",
              message: "It had a later turn.",
            }),
          );
        });
        const earlier = yield* sent.note(sending);
        isFirst = earlier === undefined;
        if (earlier === undefined) return yield* orMoved;
        const isSame = earlier.request === asked;
        if (isSameRequester(earlier, link)) {
          if (isSame) {
            if (earlier.isGuessed === true) yield* sent.note(sending, true);
            return;
          }
          asked = earlier.request;
          isFound = true;
        } else if (!isSame && earlier.toldBy !== undefined && earlier.toldBy !== requestId) {
          yield* sent.note(sending, true);
          isFirst = true;
          return yield* orMoved;
        } else {
          // By which start: the same one, asked again before its run paused, is refused again.
          yield* sent.note({ ...earlier, toldBy: requestId }, true);
          maybeStartedOn = earlier.machine;
        }
        return yield* new OrchestratorMcpFailure({
          code: "invalid_request",
          message: "An earlier try may have started it.",
        });
      });
      const sending = { ...args, clientRequestId: asked };
      return callPeer(environment, tool, success, sending, onSending).pipe(
        Effect.tapError((error) =>
          // Turned down the first time it was sent, it runs nowhere. Nor does one that is gone.
          (isFirst && isFinal(error)) || isGone(error)
            ? (input.sent?.forget(asked) ?? Effect.void)
            : Effect.void,
        ),
        Effect.catchIf(
          () => isFound,
          () => request,
        ),
      );
    });
    return insisted(environment, tool, whenOff, request).pipe(
      Effect.mapError((error) =>
        cannotContinue !== undefined
          ? new WorkflowAgentError({
              reason:
                cannotContinue.why === "gone"
                  ? `The agent's thread is no longer on ${cannotContinue.machine}, so it was not continued.`
                  : `The agent's thread on ${cannotContinue.machine} has had another turn since, so nothing was added to it.`,
              cannotContinue,
            })
          : maybeStartedOn === undefined
            ? error
            : new WorkflowAgentError({
                reason: `The agent may already be at work on ${maybeStartedOn}: its link was made again before it answered, and it does not know this Yunoo as the one that asked. Look there before you start it again.`,
                maybeStartedOn,
              }),
      ),
    );
  });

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
      const sent = yield* startCall(
        input,
        environment,
        requestId,
        "yunoo_thread_send",
        OrchestratorMcpThreadSendResult,
        {
          threadId: input.thread,
          message: input.prompt,
          mode: "queue",
          ...outputSchema,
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
    const launched = yield* startCall(
      input,
      environment,
      requestId,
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
      // Not looked at twice: one that is back by now is asked again in a moment all the same.
      if (peer.failure.reason === "unreachable") return off(yield* labelOf(environment), "");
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
      Effect.catchIf(
        (error) => error.maybeStartedOn === undefined && error.cannotContinue === undefined,
        Effect.fnUntraced(function* (
          error: WorkflowAgentError,
        ): Effect.fn.Return<AgentTurn, WorkflowAgentError> {
          const machine = error.away ?? (yield* away(environment));
          return machine === undefined ? yield* error : off(machine, requestId);
        }),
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
    /** Whether its machine restarted during the turn, which it notes in the thread as it does. */
    const wasCut = Effect.gen(function* () {
      const itemId = derive.runSignalTurnItem({
        runId: RunId.make(turn.turnId),
        signal: SERVER_RECOVERY_SIGNAL,
      });
      const { items } = yield* call(
        environment,
        "yunoo_thread_read",
        OrchestratorMcpThreadReadResult,
        { threadId: turn.threadId, itemId, limit: 1, runLimit: 1 },
        whenOff,
      );
      return items.some((item) => item.itemId === itemId);
    });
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
        const stopReason = waited.workflowStep?.stopReason;
        // Not one a person stopped. A turn that took it up there and failed is cut all the same.
        if (
          (status === "cancelled" || status === "failed") &&
          stopReason === undefined &&
          (yield* wasCut)
        ) {
          const machine = yield* labelOf(environment);
          return {
            ending: "stopped",
            detail: `${machine} restarted and cut the turn short`,
            reply: "",
            cut: { machine, turnId, at: yield* Clock.currentTimeMillis },
          };
        }
        const why = turn.bot === undefined ? undefined : stopReason;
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

  /** Stops a machine refused, by turn, so a run cancelled long ago does not ask it all the time. */
  const refusedStops = new Map<
    string,
    {
      readonly linkedAt: number | undefined;
      readonly at: number;
      readonly error: WorkflowAgentError;
    }
  >();
  /** The turn that a message `sent` to a thread started there: its id there holds our request. */
  const turnOf = Effect.fn("WorkflowAgentLinks.turnOf")(function* (
    threadId: string,
    environment: string,
    machine: string,
    sent: AgentSent | undefined,
  ) {
    if (sent === undefined) return undefined;
    const tool = "yunoo_thread_read";
    const items = yield* callPeer(environment, tool, OrchestratorMcpThreadReadResult, {
      threadId,
      view: "messages",
      limit: 100,
      maxCharsPerItem: 1,
    }).pipe(
      Effect.map((read) => read.items),
      Effect.catch((error) =>
        isFinal(error)
          ? Effect.succeed([])
          : // Off, it is asked again once it is back.
            new WorkflowAgentError({ reason: refused(environment, tool, error), machine }),
      ),
    );
    const ending = `:thread-send:${encodeURIComponent(sent.request)}`;
    return items.find(({ messageId }) => messageId?.endsWith(ending) === true)?.runId ?? undefined;
  });
  const interrupt: (
    threadId: string,
    environment: string,
    runId?: string,
    options?: Parameters<Service["interrupt"]>[1],
    sent?: AgentSent,
  ) => Effect.Effect<"stopped" | "ended", WorkflowAgentError> = Effect.fn(
    "WorkflowAgentLinks.interrupt",
  )(function* (
    threadId: string,
    environment: string,
    runId?: string,
    options?: Parameters<Service["interrupt"]>[1],
    sent?: AgentSent,
  ): Effect.fn.Return<"stopped" | "ended", WorkflowAgentError> {
    const tool = "yunoo_thread_interrupt";
    const isByRequest = threadId === "" && runId !== undefined;
    const turn = `${environment} ${threadId} ${runId ?? ""}`;
    const link = yield* linkOf(environment);
    const machine = sent?.machine || link?.label || environment;
    // A message whose answer never came: the turn at work in its thread may be a person's.
    if (threadId !== "" && runId === undefined) {
      const own = yield* turnOf(threadId, environment, machine, sent);
      if (own !== undefined) return yield* interrupt(threadId, environment, own, options, sent);
      return yield* new WorkflowAgentError({
        reason: `The agent may be at work on ${machine}, but its turn there is not known.`,
        machine,
        notAsked: true,
      });
    }
    const linkedAt = link === undefined ? undefined : DateTime.toEpochMillis(link.linkedAt);
    const now = yield* Clock.currentTimeMillis;
    const before = refusedStops.get(turn);
    if (
      options?.once === true &&
      before !== undefined &&
      before.linkedAt === linkedAt &&
      now - before.at < REFUSED_STOP_AGAIN_MS
    ) {
      return yield* before.error;
    }
    let used: PeerMcpClient.UsedLink | undefined;
    const request = callPeer(
      environment,
      tool,
      OrchestratorMcpThreadInterruptResult,
      {
        ...(isByRequest
          ? // A start whose answer never came: only its request names the thread it may have made.
            { threadId: runId, launchRequestId: runId, stop: true }
          : { threadId, ...(runId === undefined ? {} : { runId }) }),
        reason: "Its workflow run was cancelled",
      },
      (over) => Effect.sync(() => void (used = over)),
    );
    const asked = yield* (options?.once ? request : request.pipe(Effect.retry(retried))).pipe(
      Effect.result,
    );
    if (Result.isSuccess(asked)) {
      refusedStops.delete(turn);
      return asked.success.status === "interrupt_requested" ? "stopped" : "ended";
    }
    const { failure } = asked;
    // Named by its request, a thread is looked for among those of whoever asks: another requester
    // is told there is none while it works.
    const isBlind =
      isByRequest && sent !== undefined && (used === undefined || !isSameRequester(sent, used));
    const isMissing = isGone(failure);
    if (isMissing && !isBlind) {
      refusedStops.delete(turn);
      return "ended";
    }
    const error = new WorkflowAgentError({
      reason: isMissing
        ? `Environment ${environment} does not know this Yunoo as the one that started the agent.`
        : refused(environment, tool, failure),
      final: isFinal(failure),
      machine,
    });
    if (isFinal(failure)) refusedStops.set(turn, { linkedAt, at: now, error });
    return yield* error;
  });

  return { start, asked, result, interrupt };
});
