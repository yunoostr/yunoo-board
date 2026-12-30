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
import type * as SqlClient from "effect/sql/SqlClient";

import * as Bots from "../bots/Bots.ts";
import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import { AGENT_DRIVERS, BOTS_AGENT_LIST } from "./agentReleases.ts";
import * as BotAccount from "./BotAccount.ts";
import { installedVersion } from "./BotAgents.ts";
import { botReadiness } from "./botReadiness.ts";
import * as ProtectionSetup from "./ProtectionSetup.ts";
import { unsignedTasks } from "./unsignedTasks.ts";

/** `yunoo protect` runs apart from the server, and bots change on their own: looked at again. */
const LOOKED_AT_EVERY = "15 seconds";

/** `asks` the agents and GitHub, which may take seconds, or takes what they last answered. */
const readBotProtection = Effect.fn("protect.readBotProtection")(function* (asks: boolean) {
  const account = yield* BotAccount.BotAccount;
  const signIns = yield* account.signIns;
  const { bots, broken } = yield* (yield* Bots.Bots).list;
  const on = yield* account.isOn;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const noted = yield* BotAccount.readProtectState(stateDir).pipe(
    Effect.orElseSucceed(() => Option.none()),
  );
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
        signIn:
          !on || version === null
            ? ("unknown" as const)
            : asks
              ? yield* signIns.state(agent)
              : ((yield* signIns.last(agent)) ?? ("checking" as const)),
        bots: ready.flatMap(({ id, name, driver, blocked }) =>
          blocked === undefined && driver === AGENT_DRIVERS[agent] ? [{ id, name }] : [],
        ),
      };
    }),
    { concurrency: "unbounded" },
  );
  // Nothing is said of what can't be read.
  const unsigned = on ? undefined : Option.getOrUndefined(yield* Effect.option(unsignedTasks));
  const state: BotProtectionState = {
    isOn: on,
    since: on ? (Option.getOrUndefined(noted)?.since ?? null) : null,
    setup: yield* (yield* ProtectionSetup.ProtectionSetup).setup,
    ...(unsigned === undefined ? {} : { unsignedTasks: unsigned }),
    agents,
    gitHub: {
      signInInstanceId: BOTS_GITHUB_SIGN_IN_INSTANCE_ID,
      ...(!on
        ? { signIn: "unknown" as const, login: null }
        : asks
          ? yield* signIns.gitHub
          : ((yield* signIns.lastGitHub) ?? { signIn: "checking" as const, login: null })),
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
  | ProtectionSetup.ProtectionSetup
  | ServerConfig.ServerConfig
  | ServerSettings.ServerSettingsService
  | SqlClient.SqlClient;

/** The state now, then each time it changes; at once, whatever an agent takes to answer. */
export const botProtection: Stream.Stream<
  BotProtectionState,
  BotStorageError | ServerSettingsError,
  BotProtectionServices
> = Stream.unwrap(
  Effect.gen(function* () {
    const signIns = yield* (yield* BotAccount.BotAccount).signIns;
    const settings = yield* ServerSettings.ServerSettingsService;
    const signInChanges = yield* signIns.subscribe;
    const setupChanges = yield* (yield* ProtectionSetup.ProtectionSetup).subscribe;
    return Stream.mergeAll(
      [
        Stream.fromSubscription(signInChanges),
        Stream.fromSubscription(setupChanges),
        settings.streamChanges.pipe(Stream.map(() => undefined)),
        Stream.fromSchedule(Schedule.spaced(LOOKED_AT_EVERY)).pipe(Stream.map(() => undefined)),
      ],
      { concurrency: "unbounded" },
    ).pipe(
      Stream.buffer({ capacity: 1, strategy: "sliding" }),
      (changes) => Stream.concat(Stream.make(undefined), changes),
      Stream.flatMap(() => Stream.make(false, true)),
      Stream.mapEffect(readBotProtection),
      Stream.changesWith((before, after) => Equal.equals(before, after)),
    );
  }),
);
