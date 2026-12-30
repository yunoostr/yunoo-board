// @effect-diagnostics nodeBuiltinImport:off - Effect has no plain synchronous random id.
/**
 * Whether the bots' account is signed in to each agent. The agent itself says so, but it can't
 * tell that a sign-in no longer works: a turn that fails for that reason marks the sign-in files as
 * expired, until they change.
 */
import * as NodeCrypto from "node:crypto";

import { BOTS_SIGN_IN_ERROR_CODES, type BotsSignIn } from "@yunoo/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ProcessRunner from "../processRunner.ts";
import { isClaudeSignedOut } from "../provider/Drivers/ClaudeHome.ts";
import { makeGitHubState } from "./BotGitHub.ts";
import { agentProgram, BOT_SIGN_IN_STATE_SCRIPT, type BotsAgent } from "./scripts.ts";
import { asBots } from "./system.ts";

/** In the state folder: the sign-ins found expired, so a restart still says so. */
const EXPIRED_FILE = "bot-sign-ins-expired.json";
const Expired = Schema.fromJsonString(
  Schema.Record(Schema.String, Schema.Struct({ files: Schema.String, at: Schema.Number })),
);
const decodeExpired = Schema.decodeEffect(Expired);
const encodeExpired = Schema.encodeEffect(Expired);
const decodeClaudeStatus = Schema.decodeOption(
  Schema.fromJsonString(
    Schema.Struct({
      loggedIn: Schema.Boolean,
      loginExpiresAt: Schema.optionalKey(
        Schema.NullOr(Schema.Union([Schema.String, Schema.Number])),
      ),
    }),
  ),
);

/** A turn trusts for this long that the bots are signed in; that they aren't is always checked. */
const TRUSTED_FOR = Duration.minutes(5);
/** An expired sign-in is tried again after this long: the service itself may have been wrong. */
const TRIED_AGAIN_AFTER = Duration.minutes(15);

const STATUS_ARGS: Readonly<Record<BotsAgent, ReadonlyArray<string>>> = {
  claude: ["auth", "status", "--json"],
  codex: ["login", "status"],
};
const NAMES: Readonly<Record<BotsAgent, string>> = { claude: "Claude Code", codex: "Codex" };

const howToSignIn = (agent: BotsAgent) =>
  `Sign them in with \`yunoo protect login ${agent}\` on the machine Yunoo runs on, then send your message again.`;

/** What a protected bot's turn says when its agent has no sign-in that works, and its code. */
export const signInFailure = (agent: BotsAgent, signIn: "notConnected" | "expired") => ({
  code: BOTS_SIGN_IN_ERROR_CODES[agent],
  message:
    signIn === "expired"
      ? `The bots' sign-in to ${NAMES[agent]} has expired. ${howToSignIn(agent)}`
      : `The bots aren't signed in to ${NAMES[agent]}. ${howToSignIn(agent)}`,
});

/** Whether an agent failed a turn because its sign-in was refused. */
export const isSignInFailure = (
  driver: string,
  failure: { readonly code: string | null; readonly message: string },
) =>
  driver === "codex"
    ? failure.code === "unauthorized"
    : failure.code === "api_error_401" || isClaudeSignedOut(failure.message);

interface Answer {
  readonly at: number;
  /** Undefined when the agent did not answer. */
  readonly isSignedIn: boolean | undefined;
  /** Changes with the agent's sign-in files. */
  readonly files: string;
}

/** `account` gives the bots' account while protection is on. */
export const makeSignIns = Effect.fn("protect.makeSignIns")(function* (
  stateDir: string,
  account: Effect.Effect<string | undefined>,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const runner = yield* ProcessRunner.ProcessRunner;
  const changes = yield* PubSub.sliding<void>(1);
  const file = path.join(stateDir, EXPIRED_FILE);
  const answers = new Map<BotsAgent, Answer>();
  const asking = { claude: yield* Semaphore.make(1), codex: yield* Semaphore.make(1) };
  const writing = yield* Semaphore.make(1);
  const gitHub = yield* makeGitHubState(runner, account);

  const readExpired = fs.readFileString(file).pipe(
    Effect.flatMap(decodeExpired),
    // Without it, a sign-in counts as working until a turn says otherwise again.
    Effect.orElseSucceed((): typeof Expired.Type => ({})),
  );
  const setExpired = (agent: BotsAgent, mark: (typeof Expired.Type)[string] | undefined) =>
    writing.withPermit(
      Effect.gen(function* () {
        const { [agent]: before, ...others } = yield* readExpired;
        if (before === undefined && mark === undefined) return;
        const next = mark === undefined ? others : { ...others, [agent]: mark };
        const partial = `${file}.new`;
        yield* fs.writeFileString(partial, yield* encodeExpired(next));
        yield* fs.rename(partial, file);
        yield* PubSub.publish(changes, undefined);
      }).pipe(
        Effect.catch((cause) =>
          Effect.logWarning("Could not note the state of the bots' sign-in.", { cause }),
        ),
      ),
    );

  const ask = Effect.fn("protect.askSignIn")(function* (
    agent: BotsAgent,
    trusted: Duration.Duration,
  ) {
    const now = yield* Clock.currentTimeMillis;
    const known = answers.get(agent);
    if (known !== undefined && now - known.at < Duration.toMillis(trusted)) return known;
    const user = yield* account;
    const run = `yunoo-sign-in-state-${NodeCrypto.randomUUID().slice(0, 8)}`;
    const said =
      user === undefined
        ? Option.none()
        : yield* runner
            .run({
              ...asBots(user, BOT_SIGN_IN_STATE_SCRIPT, [
                agent,
                run,
                "plain",
                "/usr/local/bin:/usr/bin:/bin",
                "DISABLE_AUTOUPDATER",
                agentProgram(agent),
                ...STATUS_ARGS[agent],
              ]),
              timeout: "40 seconds",
            })
            .pipe(Effect.option);
    const end = Option.isSome(said) ? said.value.stdout.indexOf("\n") : -1;
    let isSignedIn: boolean | undefined;
    if (Option.isSome(said) && end >= 0) {
      const { code, stdout } = said.value;
      if (agent === "claude") {
        const status = Option.getOrUndefined(decodeClaudeStatus(stdout.slice(end + 1)));
        const until = Option.fromNullishOr(status?.loginExpiresAt).pipe(
          Option.flatMap(DateTime.make),
          Option.map(DateTime.toEpochMillis),
        );
        isSignedIn =
          status === undefined
            ? undefined
            : status.loggedIn && !Option.exists(until, (end) => end <= now);
      } else if (code === 0 || code === 1) {
        isSignedIn = code === 0;
      }
    }
    const answer: Answer = {
      at: now,
      isSignedIn,
      files: Option.isSome(said) && end >= 0 ? said.value.stdout.slice(0, end) : "",
    };
    answers.set(agent, answer);
    return answer;
  });

  const judge = Effect.fn("protect.judgeSignIn")(function* (agent: BotsAgent, answer: Answer) {
    const mark = (yield* readExpired)[agent];
    const signIn: BotsSignIn =
      answer.isSignedIn === undefined
        ? "unknown"
        : !answer.isSignedIn
          ? "notConnected"
          : mark !== undefined && mark.files === answer.files
            ? "expired"
            : "connected";
    return { signIn, markedAt: mark?.at, files: answer.files };
  });
  const read = Effect.fn("protect.readSignIn")(function* (
    agent: BotsAgent,
    trusted: (known: Answer | undefined) => Duration.Duration,
  ) {
    const answer = yield* asking[agent].withPermit(
      Effect.suspend(() => ask(agent, trusted(answers.get(agent)))),
    );
    return yield* judge(agent, answer);
  });

  /** For a screen: at most a minute old. */
  const state = (agent: BotsAgent) =>
    read(agent, () => Duration.minutes(1)).pipe(Effect.map(({ signIn }) => signIn));

  /** For a screen, without asking: the last answer however old, undefined before the first. */
  const last = Effect.fn("protect.lastSignIn")(function* (agent: BotsAgent) {
    const known = answers.get(agent);
    return known === undefined ? undefined : (yield* judge(agent, known)).signIn;
  });

  /** Why a turn on `agent` can't start for want of a sign-in, or nothing when it can. */
  const refusal = Effect.fn("protect.signInRefusal")(function* (agent: BotsAgent) {
    const last = yield* read(agent, (known) =>
      known?.isSignedIn === true ? TRUSTED_FOR : Duration.zero,
    );
    // The bots may have signed in again since, from a terminal.
    const { signIn, markedAt } =
      last.signIn === "expired" ? yield* read(agent, () => Duration.zero) : last;
    // An agent that gives no answer says itself what is wrong as it starts.
    if (signIn === "connected" || signIn === "unknown") return undefined;
    const now = yield* Clock.currentTimeMillis;
    if (
      signIn === "expired" &&
      markedAt !== undefined &&
      now - markedAt >= Duration.toMillis(TRIED_AGAIN_AFTER)
    ) {
      return undefined;
    }
    return signInFailure(agent, signIn);
  });

  return {
    state,
    last,
    /** Whether the bots are signed in to GitHub, and as whom: at most a minute old. */
    gitHub: gitHub.state,
    /** The same, as `last`. */
    lastGitHub: gitHub.last,
    refusal,
    /** Something may have signed the bots in or out: the agent, or GitHub, is asked again. */
    changed: (agent: BotsAgent | "gitHub") =>
      (agent === "gitHub" ? gitHub.changed : Effect.sync(() => void answers.delete(agent))).pipe(
        Effect.andThen(PubSub.publish(changes, undefined)),
        Effect.asVoid,
      ),
    /** Changes with the agent's sign-in, as last seen: what an agent that starts now signs in with. */
    files: (agent: BotsAgent) => answers.get(agent)?.files,
    /**
     * A turn of a bot's was refused for its sign-in, by an agent started when `files` was as given:
     * when the bots signed in since, that new sign-in is not the one refused.
     */
    failed: Effect.fn("protect.signInFailed")(function* (
      agent: BotsAgent,
      startedWith: string | undefined,
    ) {
      const { files, signIn } = yield* read(agent, () => Duration.zero);
      if (signIn !== "connected" && signIn !== "expired") return;
      if (startedWith !== undefined && startedWith !== files) return;
      yield* setExpired(agent, { files, at: yield* Clock.currentTimeMillis });
    }),
    /** A turn of a bot's went through: whatever was noted, its sign-in works. */
    worked: (agent: BotsAgent) => setExpired(agent, undefined),
    subscribe: PubSub.subscribe(changes),
  };
});
export type SignIns = Effect.Success<ReturnType<typeof makeSignIns>>;
