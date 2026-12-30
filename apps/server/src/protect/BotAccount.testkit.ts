import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";

import * as BotAccount from "./BotAccount.ts";
import type { SignIns } from "./signIns.ts";

/** The bots signed in to every agent, with nothing noted. */
export const signedIn: SignIns = {
  state: () => Effect.succeed("connected"),
  last: () => Effect.succeed("connected"),
  gitHub: Effect.succeed({ signIn: "connected", login: "bots" }),
  lastGitHub: Effect.succeed({ signIn: "connected", login: "bots" }),
  refusal: () => Effect.undefined,
  changed: () => Effect.void,
  files: () => undefined,
  failed: () => Effect.void,
  worked: () => Effect.void,
  subscribe: PubSub.unbounded<void>().pipe(Effect.flatMap(PubSub.subscribe)),
};

type Members = Partial<BotAccount.BotAccount["Service"]> &
  Pick<BotAccount.BotAccount["Service"], "bound" | "runsAsOwner" | "release" | "launch">;

/** The bots' account with `members`; what else is asked of it fails, but for a sign-in check. */
export const layerTest = (members: Members) =>
  Layer.mock(BotAccount.BotAccount)({
    signIns: Effect.succeed(signedIn),
    checkSignIn: () => Effect.void,
    ...members,
  });

/** Protection off: bots run as the owner. */
export const layerOff = layerTest({
  bound: () => false,
  runsAsOwner: () => true,
  release: () => {},
  launch: () => undefined,
  isOn: Effect.succeed(false),
  prepare: () => Effect.void,
});
