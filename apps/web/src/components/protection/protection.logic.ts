import {
  type BotsConnection,
  botsConnections,
  isMissing,
} from "@yunoo/client-runtime/state/botProtection";
import type { BotProtectionSetup, BotProtectionState } from "@yunoo/contracts";

export type SetupFailure = NonNullable<BotProtectionSetup["failure"]>;

export type ProtectView =
  | { readonly id: "intro" }
  | { readonly id: "waiting"; readonly step: NonNullable<BotProtectionSetup["step"]> }
  | { readonly id: "failure"; readonly failure: SetupFailure }
  | { readonly id: "connect"; readonly connection: BotsConnection }
  | { readonly id: "protected"; readonly missing: ReadonlyArray<BotsConnection> };

/** What the person did in this window; the rest is the server's. */
export interface ProtectSteps {
  /** Protection was on already when it opened: it starts from what is left to do. */
  readonly openedOn: boolean;
  /** The failure known when it opened, or when the person tried again: not news. */
  readonly seenFailure: string | null;
  /** They asked for protection and the server didn't say yet that it started. */
  readonly starting: boolean;
  /** The connections they left for later. */
  readonly later: ReadonlyArray<BotsConnection["id"]>;
  /** The one they chose from the last screen. */
  readonly chosen: BotsConnection["id"] | null;
}

/** Where the window is: always read from the server's state, so any part of it can be redone. */
export function protectView(state: BotProtectionState, steps: ProtectSteps): ProtectView {
  if (!state.isOn) {
    const { failure, step } = state.setup;
    if (step !== null) return { id: "waiting", step };
    if (failure !== null && failure.at !== steps.seenFailure) return { id: "failure", failure };
    // `command`: it tried, and no window can open there.
    return steps.starting && state.setup.turnOn === "window"
      ? { id: "waiting", step: "preparing" }
      : { id: "intro" };
  }
  const left = botsConnections(state).filter(({ signIn }) => signIn !== "connected");
  const next =
    left.find(({ id }) => id === steps.chosen) ??
    (steps.openedOn ? undefined : left.find(({ id }) => !steps.later.includes(id)));
  return next === undefined
    ? { id: "protected", missing: left.filter(isMissing) }
    : { id: "connect", connection: next };
}

/** Changes when the person is somewhere else in the window, not when what they look at moves on. */
export const viewKey = (view: ProtectView) =>
  view.id === "connect"
    ? `connect ${view.connection.id}`
    : view.id === "waiting"
      ? `waiting ${view.step}`
      : view.id;

/** The agents bots need that aren't connected: those bots don't start. */
export const missingAgents = (state: BotProtectionState) =>
  state.isOn ? botsConnections(state).filter((each) => each.bots !== null && isMissing(each)) : [];

/**
 * Where the window that turns protection off is. `failure` also covers what the server could not
 * finish once protection was off.
 */
export function turnOffView(
  { setup }: BotProtectionState,
  steps: Pick<ProtectSteps, "seenFailure" | "starting">,
): "confirm" | "command" | "password" | "applying" | "failure" {
  const { turnOff } = setup;
  const step = turnOff?.step ?? null;
  if (step !== null) return step;
  const failure = turnOff?.failure ?? null;
  if (failure !== null && failure.at !== steps.seenFailure) return "failure";
  // `command`: this server never could, or it tried and no window can open there.
  if (turnOff === undefined || setup.turnOn !== "window") return "command";
  return steps.starting ? "password" : "confirm";
}

/** Whether protection went off since that window opened, with nothing left to say there. */
export function isTurnedOff({ isOn, setup }: BotProtectionState, seenFailure: string | null) {
  const step = setup.turnOff?.step ?? null;
  const failedAt = setup.turnOff?.failure?.at ?? null;
  return !isOn && step === null && (failedAt === null || failedAt === seenFailure);
}
