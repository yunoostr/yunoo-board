import {
  type AutomationsHeld,
  type AutomationSummary,
  type EnvironmentId,
  type WorkflowRunsSnapshot,
  WS_METHODS,
} from "@yunoo/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { mFallback, msg, part, plural } from "gt-i18n";
import type { M } from "gt-i18n";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { type EnvironmentRpcInput, runStream } from "../rpc/client.ts";
import { workflowRunsKey } from "../workflows.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
  createEnvironmentSubscriptionAtomFamily,
} from "./runtime.ts";

/** An automation with the environment it runs on: ids are unique within one. */
export interface EnvironmentAutomation {
  readonly environmentId: EnvironmentId;
  readonly automation: AutomationSummary;
}

const NAMES_SHOWN = 8;

/** What goes on by itself once the automations of a server run again, a sentence each. */
export function automationsHeldText(
  { active, pausedRuns, unfinishedRuns, waitingStarts }: AutomationsHeld,
  resolve: M = mFallback,
): ReadonlyArray<string> {
  const names = active.slice(0, NAMES_SHOWN).map(({ name }) => name);
  const list = [...names, ...(active.length > names.length ? ["…"] : [])].join(", ");
  const said = [
    ...(active.length === 0
      ? []
      : [
          resolve(
            msg`${plural(
              { count: active.length },
              {
                one: part`${{ count: active.length }} automation is on: ${{ names: list }}.`,
                other: part`${{ count: active.length }} automations are on: ${{ names: list }}.`,
              },
            )}`,
          ),
        ]),
    ...(unfinishedRuns === 0
      ? []
      : [
          resolve(
            msg`${plural(
              { count: unfinishedRuns },
              {
                one: part`${{ count: unfinishedRuns }} unfinished run goes on where it stopped.`,
                other: part`${{ count: unfinishedRuns }} unfinished runs go on where they stopped.`,
              },
            )}`,
          ),
        ]),
    ...(pausedRuns === 0
      ? []
      : [
          resolve(
            msg`${plural(
              { count: pausedRuns },
              {
                one: part`${{ count: pausedRuns }} run has stopped before the end: it goes on once you resume it, or at its next try.`,
                other: part`${{ count: pausedRuns }} runs have stopped before the end: each goes on once you resume it, or at its next try.`,
              },
            )}`,
          ),
        ]),
    ...(waitingStarts === 0
      ? []
      : [
          resolve(
            msg`${plural(
              { count: waitingStarts },
              {
                one: part`${{ count: waitingStarts }} start that was waiting its turn goes ahead.`,
                other: part`${{ count: waitingStarts }} starts that were waiting their turn go ahead.`,
              },
            )}`,
          ),
        ]),
  ];
  return said.length > 0 ? said : [resolve(msg("None is on: restarting them starts nothing."))];
}

/** What pausing every automation does, on one server or several. */
export type AutomationsPausing = NonNullable<AutomationsHeld["pausing"]>;

/** The same for all these servers together. */
export const pausingTogether = (all: ReadonlyArray<AutomationsPausing>): AutomationsPausing => ({
  active: all.reduce((sum, { active }) => sum + active, 0),
  underWay: all.reduce((sum, { underWay }) => sum + underWay, 0),
  waiting: all.reduce((sum, { waiting }) => sum + waiting, 0),
});

/** What to know before every automation is paused, a sentence each. */
export function pauseAllText(
  { active, underWay, waiting }: AutomationsPausing,
  /** Workflows written in code run there too. */
  hasCode: boolean,
  resolve: M = mFallback,
): ReadonlyArray<string> {
  return [
    resolve(
      msg`${plural(
        { count: active },
        {
          one: part`${{ count: active }} automation is on, scheduled tasks included. It starts nothing more until you turn it back on.`,
          other: part`${{ count: active }} automations are on, scheduled tasks included. They start nothing more until you turn them back on.`,
        },
      )}`,
    ),
    underWay === 0
      ? resolve(msg("No run is under way."))
      : resolve(
          msg`${plural(
            { count: underWay },
            {
              one: part`${{ count: underWay }} run is under way: it goes to its end.`,
              other: part`${{ count: underWay }} runs are under way: they go to their end.`,
            },
          )}`,
        ),
    ...(waiting === 0
      ? []
      : [
          resolve(
            msg`${plural(
              { count: waiting },
              {
                one: part`${{ count: waiting }} start that waits its turn is dropped.`,
                other: part`${{ count: waiting }} starts that wait their turn are dropped.`,
              },
            )}`,
          ),
        ]),
    ...(hasCode
      ? [resolve(msg("Workflow files are not paused: they are stopped from their own page."))]
      : []),
  ];
}

/** How many automations a pause of all of them left paused. */
export const pausedTogetherIn = (automations: ReadonlyArray<AutomationSummary>) =>
  automations.filter((each) => each.pausedTogether === true).length;

/** Whether a run is over, or stopped on a step, as text. */
const runMoment = (run: WorkflowRunsSnapshot["runs"][number] | undefined) =>
  run === undefined ? undefined : `${run.endedAt ?? ""} ${run.status === "paused"}`;

/**
 * The automations of each environment, read again every half minute for how their runs went.
 * `workflowsLive` is the live list of runs, which says when a history changed.
 */
export function createAutomationEnvironmentAtoms<R, E, EL>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
  workflowsLive: (target: {
    readonly environmentId: EnvironmentId;
    readonly input: Record<string, never>;
  }) => Atom.Atom<AsyncResult.AsyncResult<WorkflowRunsSnapshot, EL>>,
) {
  return {
    list: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:automations:list",
      tag: WS_METHODS.automationsList,
      refreshIntervalMs: 30_000,
    }),
    held: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:automations:held",
      tag: WS_METHODS.automationsHeld,
      staleTimeMs: 0,
    }),
    // A command, not a cached query: the editor always opens on what the server has now.
    read: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:automations:read",
      tag: WS_METHODS.automationsGet,
    }),
    names: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:automations:names",
      tag: WS_METHODS.automationsNames,
    }),
    create: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:automations:create",
      tag: WS_METHODS.automationsCreate,
    }),
    updateDraft: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:automations:update-draft",
      tag: WS_METHODS.automationsUpdateDraft,
    }),
    restartDraft: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:automations:restart-draft",
      tag: WS_METHODS.automationsRestartDraft,
    }),
    publish: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:automations:publish",
      tag: WS_METHODS.automationsPublish,
    }),
    // A command, not a cached query: what is told is what the server has at that moment.
    readPublishLoss: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:automations:read-publish-loss",
      tag: WS_METHODS.automationsPublishLoss,
    }),
    delete: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:automations:delete",
      tag: WS_METHODS.automationsDelete,
    }),
    setEnabled: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:automations:set-enabled",
      tag: WS_METHODS.automationsSetEnabled,
    }),
    pauseAll: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:automations:pause-all",
      tag: WS_METHODS.automationsPauseAll,
    }),
    resumeAll: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:automations:resume-all",
      tag: WS_METHODS.automationsResumeAll,
    }),
    runNow: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:automations:run-now",
      tag: WS_METHODS.automationsRunNow,
    }),
    tryIt: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:automations:try",
      tag: WS_METHODS.automationsTry,
    }),
    examples: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:automations:examples",
      tag: WS_METHODS.automationsExamples,
    }),
    // Commands, not cached queries: the address is a secret, kept no longer than its screen.
    hook: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:automations:hook",
      tag: WS_METHODS.automationsHook,
    }),
    rotateHook: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:automations:rotate-hook",
      tag: WS_METHODS.automationsRotateHook,
    }),
    setHookKey: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:automations:set-hook-key",
      tag: WS_METHODS.automationsSetHookKey,
    }),
    setHookInternet: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:automations:set-hook-internet",
      tag: WS_METHODS.automationsSetHookInternet,
    }),
    /** Whether the Internet reaches the addresses open to it. Only a server that opens some says. */
    internetDoor: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:automations:internet-door",
      tag: WS_METHODS.automationsInternetSubscribe,
    }),
    // Listens while its screen is open, and for one call: a new connection does not ask again.
    waitForCall: createEnvironmentSubscriptionAtomFamily(runtime, {
      label: "environment-data:automations:wait-for-call",
      subscribe: (input: EnvironmentRpcInput<typeof WS_METHODS.automationsWaitForCall>) =>
        runStream(WS_METHODS.automationsWaitForCall, input),
      idleTtlMs: 0,
    }),
    keepExample: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:automations:keep-example",
      tag: WS_METHODS.automationsKeepExample,
    }),
    /** What bots prepared for the owner to decide on, live. */
    proposals: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:automations:proposals",
      tag: WS_METHODS.automationsSubscribeProposals,
    }),
    // A command, not a cached query: what is applied is what the server has now.
    readProposal: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:automations:read-proposal",
      tag: WS_METHODS.automationsGetProposal,
    }),
    applyProposal: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:automations:apply-proposal",
      tag: WS_METHODS.automationsApplyProposal,
    }),
    keepProposal: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:automations:keep-proposal",
      tag: WS_METHODS.automationsKeepProposal,
    }),
    refuseProposal: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:automations:refuse-proposal",
      tag: WS_METHODS.automationsRefuseProposal,
    }),
    askBot: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:automations:ask-bot",
      tag: WS_METHODS.automationsAskBot,
    }),
    stepToFix: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:automations:step-to-fix",
      tag: WS_METHODS.automationsStepToFix,
      staleTimeMs: 0,
    }),
    fixItem: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:automations:fix-item",
      tag: WS_METHODS.automationsFixItem,
    }),
    fixStep: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:automations:fix-step",
      tag: WS_METHODS.automationsFixStep,
    }),
    events: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:automations:events",
      tag: WS_METHODS.automationsEvents,
    }),
    history: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:automations:history",
      tag: WS_METHODS.automationsHistory,
      // A start that did not happen is no run: the interval brings those, and opening it again does.
      refreshIntervalMs: 30_000,
      staleTimeMs: 0,
      refreshTrigger: ({ environmentId, input }) => {
        const live = workflowsLive({ environmentId, input: {} });
        return Atom.make((get) =>
          workflowRunsKey(
            Option.getOrUndefined(AsyncResult.value(get(live))),
            `automation:${input.id}`,
          ),
        );
      },
    }),
    run: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:automations:run",
      tag: WS_METHODS.automationsRun,
      // How a run ended says whether it had begun; one that goes on may have been corrected.
      refreshTrigger: ({ environmentId, input }) => {
        const live = workflowsLive({ environmentId, input: {} });
        return Atom.make((get) =>
          runMoment(
            Option.getOrUndefined(AsyncResult.value(get(live)))?.runs.find(
              (run) => run.runId === input.runId,
            ),
          ),
        );
      },
    }),
  };
}
