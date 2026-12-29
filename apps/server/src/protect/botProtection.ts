/** What a screen shows of protection: the bots' agents, their sign-in, and who can't start. */
import {
  BOTS_GITHUB_SIGN_IN_INSTANCE_ID,
  BOTS_SIGN_IN_INSTANCE_IDS,
  type BotProtectionState,
  type BotStorageError,
  type ServerSettingsError,
} from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";

import * as Bots from "../bots/Bots.ts";
import * as ServerSettings from "../serverSettings.ts";
import { AGENT_DRIVERS, BOTS_AGENT_LIST } from "./agentReleases.ts";
import * as BotAccount from "./BotAccount.ts";
import { installedVersion } from "./BotAgents.ts";
import { botReadiness } from "./botReadiness.ts";

/** `yunoo protect` runs apart from the server, and bots change on their own: looked at again. */
const LOOKED_AT_EVERY = "15 seconds";

const readBotProtection = Effect.fn("protect.readBotProtection")(function* () {
  const account = yield* BotAccount.BotAccount;
  const signIns = yield* account.signIns;
  const { bots, broken } = yield* (yield* Bots.Bots).list;
  const on = yield* account.isOn;
  const ready = botReadiness(
    bots,
    yield* (yield* ServerSettings.ServerSettingsService).getSettings,
  );
  const agents = yield* Effect.forEach(
    BOTS_AGENT_LIST,
    Effect.fnUntraced(function* (agent) {
      const version = Option.getOrNull(yield* installedVersion(agent));
      return {
        agent,
        signInInstanceId: BOTS_SIGN_IN_INSTANCE_IDS[agent],
        version,
        signIn: on && version !== null ? yield* signIns.state(agent) : ("unknown" as const),
        bots: ready.flatMap(({ id, name, driver, blocked }) =>
          blocked === undefined && driver === AGENT_DRIVERS[agent] ? [{ id, name }] : [],
        ),
      };
    }),
    { concurrency: "unbounded" },
  );
  const state: BotProtectionState = {
    isOn: on,
    agents,
    gitHub: {
      signInInstanceId: BOTS_GITHUB_SIGN_IN_INSTANCE_ID,
      ...(on ? yield* signIns.gitHub : { signIn: "unknown" as const, login: null }),
    },
    blocked: ready.flatMap(({ id, name, blocked }) =>
      blocked === undefined
        ? []
        : [
            {
              id,
              name,
              reason: blocked.reason,
              detail: blocked.reason === "agent" ? blocked.driver : blocked.variable,
            },
          ],
    ),
    leftOut: ready.flatMap(({ id, name, leftOut }) =>
      leftOut.length === 0 ? [] : [{ id, name, settings: leftOut }],
    ),
    unread: broken.map(({ id }) => id),
  };
  return state;
});

export type BotProtectionServices =
  | BotAccount.BotAccount
  | Bots.Bots
  | FileSystem.FileSystem
  | Path.Path
  | ServerSettings.ServerSettingsService;

/** The state now, then each time it changes. */
export const botProtection: Stream.Stream<
  BotProtectionState,
  BotStorageError | ServerSettingsError,
  BotProtectionServices
> = Stream.unwrap(
  Effect.gen(function* () {
    const signIns = yield* (yield* BotAccount.BotAccount).signIns;
    const settings = yield* ServerSettings.ServerSettingsService;
    const signInChanges = yield* signIns.subscribe;
    return Stream.mergeAll(
      [
        Stream.fromSubscription(signInChanges),
        settings.streamChanges.pipe(Stream.map(() => undefined)),
        Stream.fromSchedule(Schedule.spaced(LOOKED_AT_EVERY)).pipe(Stream.map(() => undefined)),
      ],
      { concurrency: "unbounded" },
    ).pipe(
      Stream.buffer({ capacity: 1, strategy: "sliding" }),
      (changes) => Stream.concat(Stream.make(undefined), changes),
      Stream.mapEffect(() => readBotProtection()),
      Stream.changesWith((before, after) => Equal.equals(before, after)),
    );
  }),
);
