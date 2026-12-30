import {
  type AppAccount,
  type Bot,
  type BotId,
  type BotProtectionState,
  BOTS_GITHUB_SIGN_IN_INSTANCE_ID,
  type ProviderInstanceId,
  WS_METHODS,
} from "@yunoo/contracts";
import type { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

/** The bots' protection, for a server with the `botProtection` capability. */
export function createBotProtectionEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    state: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:bot-protection:state",
      tag: WS_METHODS.botProtectionSubscribe,
    }),
    /** Answers once it started: `state` says how it goes. */
    turnOn: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bot-protection:turn-on",
      tag: WS_METHODS.botProtectionTurnOn,
    }),
    /** As `turnOn`, for a server whose `setup` has `turnOff`. */
    turnOff: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bot-protection:turn-off",
      tag: WS_METHODS.botProtectionTurnOff,
    }),
    cancel: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:bot-protection:cancel",
      tag: WS_METHODS.botProtectionCancel,
    }),
  };
}

/** Whether the bots are kept to what they are given: on, and where that holds. */
export const isProtected = ({ isOn, setup }: BotProtectionState) => isOn && setup.holds !== false;

type SignIn = BotProtectionState["gitHub"]["signIn"];

/** A sign-in the bots share, with who waits for it. */
export interface BotsConnection {
  readonly id: "claude" | "codex" | "gitHub";
  /** The product's name, the same in every language. */
  readonly name: string;
  /** What the `provider.auth.*` calls take. */
  readonly instanceId: ProviderInstanceId;
  /** Null for GitHub: every bot uses it, and starts without it. */
  readonly bots: ReadonlyArray<{ readonly id: BotId; readonly name: string }> | null;
  /** `absent`: the bots don't have this agent, so there is nothing to sign in to. */
  readonly signIn: SignIn | "absent";
}

/** The connections the bots here need: an agent none runs on isn't asked for. */
export const botsConnections = (state: BotProtectionState): ReadonlyArray<BotsConnection> => {
  const agents = state.agents.flatMap(
    ({ agent, bots, signIn, signInInstanceId, version }): ReadonlyArray<BotsConnection> =>
      bots.length === 0
        ? []
        : [
            {
              id: agent,
              name: agent === "claude" ? "Claude" : "Codex",
              instanceId: signInInstanceId,
              bots,
              signIn: state.isOn && version === null ? "absent" : signIn,
            },
          ],
  );
  return [
    ...agents,
    {
      id: "gitHub",
      name: "GitHub",
      instanceId: BOTS_GITHUB_SIGN_IN_INSTANCE_ID,
      bots: null,
      signIn: state.gitHub.signIn,
    },
  ];
};

/** Known to be missing: one still checked, or that didn't answer, isn't said to be. */
export const isMissing = ({ signIn }: BotsConnection) =>
  signIn === "notConnected" || signIn === "expired" || signIn === "absent";

/** The bots in full access that have an app through one of `accounts`, in the owner's order. */
export const botsBeyondTheirApps = (
  accounts: ReadonlyArray<AppAccount>,
  bots: ReadonlyArray<Bot>,
) => {
  const having = new Set(accounts.flatMap((account) => account.bots.map(({ id }) => id)));
  return bots.filter((bot) => bot.permissions === "full-access" && having.has(bot.id));
};
