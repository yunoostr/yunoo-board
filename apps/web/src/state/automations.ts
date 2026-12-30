import {
  type AutomationWaits,
  heldAutomationRuns,
  isSameHeldRuns,
} from "@yunoo/client-runtime/state/automations-by-bot";
import { useAtomValue } from "@effect/atom-react";
import {
  type EnvironmentAutomation,
  createAutomationEnvironmentAtoms,
} from "@yunoo/client-runtime/state/automations";
import {
  type AutomationProjectServices,
  type AutomationProposalEnd,
  type AutomationProposalList,
  type AutomationProposalSummary,
  type EnvironmentId,
  type ExecutionEnvironmentCapabilities,
  type ScopedThreadRef,
  type ThreadId,
  isManagedSettingPath,
} from "@yunoo/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { automationEntriesAtom, useAutomationInbox } from "./inbox";
import { environmentPresentations, environmentSummaries } from "./presentation";
import { environmentQueryDataAtom, useEnvironmentQuery } from "./query";
import { serverEnvironment } from "./server";

export const automationEnvironment = createAutomationEnvironmentAtoms(
  connectionAtomRuntime,
  serverEnvironment.workflowsLive,
);

/** Whether a server's list failed the last time it was read; true still while it is read again. */
const isListFailedAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) =>
    AsyncResult.isFailure(get(automationEnvironment.list({ environmentId, input: {} }))),
  ).pipe(Atom.withLabel(`web-automations-failed:${environmentId}`)),
);

/** A server whose automations could not be read. */
export interface UnreadAutomations {
  readonly environmentId: EnvironmentId;
  /** Those it sent before are still shown: they may no longer be true. */
  readonly isListed: boolean;
}

/** Every automation of each connected server that has them on. */
const automationsAtom = Atom.make((get) => {
  const connected = get(environmentSummaries.connectedEnvironmentIdsAtom);
  const configs = get(environmentPresentations.serverConfigsAtom);
  const entries: Array<EnvironmentAutomation> = [];
  const environments: Array<EnvironmentId> = [];
  /** Each server's projects and their services, for templates before any automation uses them. */
  const services = new Map<EnvironmentId, AutomationProjectServices>();
  /** The servers where no automation runs for now. */
  const stopped: Array<EnvironmentId> = [];
  /** The servers whose automations are not read yet. */
  const loading: Array<EnvironmentId> = [];
  /** The servers whose automations could not be read: having none of them is not having none. */
  const unread: Array<UnreadAutomations> = [];
  /** The servers that have them off, until a person restarts them there. */
  const off: Array<EnvironmentId> = [];
  for (const environmentId of connected) {
    const isOn = configs.get(environmentId)?.settings.automationsEnabled;
    if (isOn === false) off.push(environmentId);
    if (isOn !== true) continue;
    environments.push(environmentId);
    const list = automationEnvironment.list({ environmentId, input: {} });
    const state = get(environmentQueryDataAtom(list));
    if (state === null && get(list)._tag === "Initial") loading.push(environmentId);
    if (get(isListFailedAtom(environmentId))) {
      unread.push({ environmentId, isListed: state !== null });
    }
    if (state?.stopped === true) stopped.push(environmentId);
    if (state?.services !== undefined) services.set(environmentId, state.services);
    entries.push(
      ...(state?.automations ?? []).map((automation) => ({ environmentId, automation })),
    );
  }
  return {
    entries,
    environments,
    off,
    services,
    stopped,
    loading,
    loaded: loading.length === 0,
    unread,
  };
}).pipe(Atom.withLabel("web-automations"));

/** Whether the page has something to show: only an organization that keeps all of it off hides it. */
const automationsOfferedAtom = Atom.make((get) => {
  const configs = get(environmentPresentations.serverConfigsAtom);
  return get(environmentSummaries.connectedEnvironmentIdsAtom).some((environmentId) => {
    const config = configs.get(environmentId);
    if (config === undefined) return false;
    const { managedPolicy, settings } = config;
    return (
      settings.automationsEnabled ||
      settings.workflowsEnabled ||
      !isManagedSettingPath(managedPolicy, "automationsEnabled") ||
      !isManagedSettingPath(managedPolicy, "workflowsEnabled")
    );
  });
}).pipe(Atom.withLabel("web-automations-offered"));

export function useAutomationsOffered(): boolean {
  return useAtomValue(automationsOfferedAtom);
}

/** What a bot prepared, with the server it is on. */
export interface EnvironmentProposal {
  readonly environmentId: EnvironmentId;
  readonly proposal: AutomationProposalSummary;
}

/** Whether a server gives what bots prepared: with automations on, and not older than them. */
export const hasProposals = (config: {
  readonly settings: { readonly automationsEnabled: boolean };
  readonly environment: {
    readonly capabilities: Pick<ExecutionEnvironmentCapabilities, "automationProposals">;
  };
}) =>
  config.settings.automationsEnabled &&
  config.environment.capabilities.automationProposals === true;

/** What bots prepared and wait on their owner for, latest first; none from a server before them. */
const proposalsAtom = Atom.make((get) => {
  const configs = get(environmentPresentations.serverConfigsAtom);
  return get(environmentSummaries.connectedEnvironmentIdsAtom)
    .flatMap((environmentId): ReadonlyArray<EnvironmentProposal> => {
      const config = configs.get(environmentId);
      if (config === undefined || !hasProposals(config)) return [];
      const list = automationEnvironment.proposals({ environmentId, input: {} });
      return (get(environmentQueryDataAtom(list))?.proposals ?? []).map((proposal) => ({
        environmentId,
        proposal,
      }));
    })
    .toSorted((left, right) => right.proposal.updatedAt.localeCompare(left.proposal.updatedAt));
}).pipe(Atom.withLabel("web-automations-proposals"));

/** The servers whose bots can be asked for an automation. */
const askableAtom = Atom.make((get) => {
  const configs = get(environmentPresentations.serverConfigsAtom);
  return get(environmentSummaries.connectedEnvironmentIdsAtom).filter((environmentId) => {
    const config = configs.get(environmentId);
    return config !== undefined && hasProposals(config);
  });
}).pipe(Atom.withLabel("web-automations-askable"));

/** The servers where this client may pause every automation at once: none older than that. */
const pausableAtom = Atom.make((get) => {
  const configs = get(environmentPresentations.serverConfigsAtom);
  return get(environmentSummaries.connectedEnvironmentIdsAtom).filter(
    (environmentId) =>
      configs.get(environmentId)?.environment.capabilities.automationsPauseAll === true &&
      get(automationEnvironment.pauseAll.permissionAtom(environmentId)),
  );
}).pipe(Atom.withLabel("web-automations-pausable"));

export function usePausableEnvironments(): ReadonlyArray<EnvironmentId> {
  return useAtomValue(pausableAtom);
}

/** The approvals an automation waits on: the oldest, to open it, and how many there are. */
export interface WaitingApproval {
  readonly itemId: string;
  readonly question: string;
  /** Who wrote `question` when the owner did not, as an approval's `titleFrom`. */
  readonly questionFrom?: string | undefined;
  readonly createdAt: string;
  readonly count: number;
}

/** The approval each automation waits on, by environment and automation. */
const waitingApprovalsAtom = Atom.make((get) => {
  const waiting = new Map<string, WaitingApproval>();
  for (const { environmentId, item } of get(automationEntriesAtom).entries) {
    if (item.kind === "approval" && item.outcome === null) {
      const key = `${environmentId}/${item.automationId}`;
      const known = waiting.get(key);
      const oldest = known === undefined || item.createdAt < known.createdAt;
      waiting.set(key, {
        ...(oldest
          ? {
              itemId: item.id,
              question: item.asked?.title ?? item.question,
              questionFrom: item.asked?.titleFrom,
              createdAt: item.createdAt,
            }
          : known),
        count: (known?.count ?? 0) + 1,
      });
    }
  }
  return waiting;
}).pipe(Atom.withLabel("web-automations-waiting"));

/** The runs that wait for their owner, on the servers whose live list is read. */
const heldRunsAtom = Atom.make((get): AutomationWaits["runs"] => {
  const configs = get(environmentPresentations.serverConfigsAtom);
  return new Map(
    get(environmentSummaries.connectedEnvironmentIdsAtom).flatMap((environmentId) => {
      if (configs.get(environmentId)?.settings.automationsEnabled !== true) return [];
      const live = get(serverEnvironment.workflowsLive({ environmentId, input: {} }));
      // A list that failed still has its last value, which misses what asks since.
      if (!AsyncResult.isSuccess(live)) return [];
      return [[environmentId, heldAutomationRuns(live.value.runs)] as const];
    }),
  );
}).pipe(
  Atom.withEquality<AutomationWaits["runs"]>(isSameHeldRuns),
  Atom.withLabel("web-automations-held-runs"),
);

/** What the automations of every server wait for their owner on. */
export function useAutomationWaits(): AutomationWaits {
  return { inbox: useAutomationInbox().waiting, runs: useAtomValue(heldRunsAtom) };
}

/**
 * Whether an automation needs its owner on the page and nowhere else: it cannot start, or its last
 * run stopped on an error. Not while it is paused. An approval, a disconnected account or a state or
 * label gone each have an item in the inbox, which counts them once.
 */
export const needsOwner = ({ automation }: EnvironmentAutomation) =>
  !(automation.publishedVersion !== null && !automation.enabled) &&
  (automation.cannotStart !== undefined || automation.lastRun?.status === "stopped");

const needingOwnerAtom = Atom.make(
  (get) => get(automationsAtom).entries.filter((entry) => needsOwner(entry)).length,
).pipe(Atom.withLabel("web-automations-needing-owner"));

/**
 * The automations of every server that has them on, the approval each one waits on, and the
 * servers they come from: none while no connected server has them on.
 */
export function useAutomations() {
  return { ...useAtomValue(automationsAtom), waiting: useAtomValue(waitingApprovalsAtom) };
}

/**
 * Finds the automation that holds a scheduled task: none while its server has automations off, or
 * does not say which one.
 */
export function useAutomationOfTask() {
  const { entries } = useAtomValue(automationsAtom);
  return (environmentId: EnvironmentId, taskId: string) =>
    entries.find(
      (entry) => entry.environmentId === environmentId && entry.automation.task === taskId,
    )?.automation.id;
}

/** What bots prepared for their owner to decide on, on every server that has them. */
export function useAutomationProposals(): ReadonlyArray<EnvironmentProposal> {
  return useAtomValue(proposalsAtom);
}

/** The servers whose bots can be asked for an automation: none older than that. */
export function useAskableEnvironments(): ReadonlyArray<EnvironmentId> {
  return useAtomValue(askableAtom);
}

/** What was prepared in a thread, latest first: what waits for its owner, and what was decided. */
export interface ThreadProposals {
  readonly waiting: ReadonlyArray<AutomationProposalSummary>;
  readonly ended: ReadonlyArray<AutomationProposalEnd>;
}

export const proposalsIn = (
  { ended, proposals }: AutomationProposalList,
  threadId: ThreadId,
  /** Leaves out what was decided before this time. */
  since = "",
): ThreadProposals => ({
  waiting: proposals
    .filter((each) => each.threadId === threadId)
    .toSorted((left, right) => right.updatedAt.localeCompare(left.updatedAt)),
  ended: ended
    .filter((each) => each.threadId === threadId && each.at >= since)
    // Prepared again since, it waits: how it ended before is past.
    .filter(({ id }) => !proposals.some((each) => each.id === id))
    .toSorted((left, right) => right.at.localeCompare(left.at)),
});

const NO_PROPOSALS: ThreadProposals = { waiting: [], ended: [] };

export function useThreadProposals(
  threadRef: ScopedThreadRef | null,
  since?: string,
): ThreadProposals {
  const askable = useAskableEnvironments();
  const { data } = useEnvironmentQuery(
    threadRef === null || !askable.includes(threadRef.environmentId)
      ? null
      : automationEnvironment.proposals({ environmentId: threadRef.environmentId, input: {} }),
  );
  return threadRef === null || data === null
    ? NO_PROPOSALS
    : proposalsIn(data, threadRef.threadId, since);
}

/** How many automations need their owner, which the sidebar's dot says. */
export function useAutomationsNeedingOwner(): number {
  return useAtomValue(needingOwnerAtom);
}
