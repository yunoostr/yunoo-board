import type { EnvironmentAutomation } from "@yunoo/client-runtime/state/automations";
import {
  defaultSpaceRef,
  isInOpenSpace,
  isServerInOpenSpace,
  spaceRefOfBot,
  spaceRefsOfAutomation,
} from "@yunoo/client-runtime/state/open-space";
import type { AutomationSummary, EnvironmentId } from "@yunoo/contracts";

import { useAutomationProposals, useAutomations } from "~/state/automations";
import { useCodeWorkflows, useStoppedWorkflowEnvironmentIds } from "~/state/codeWorkflows";
import { useEnvironments } from "~/state/environments";
import { useSpaceView } from "~/state/spaces";

export type AutomationShow = "all" | "active" | "paused";

export const isPaused = (automation: AutomationSummary) =>
  !automation.enabled && automation.publishedVersion !== null;

/** What the page of the automations lists, of the open space, under what its owner asked to see. */
export function useListedAutomations(asked: {
  readonly show: AutomationShow;
  /** Every machine when there is none. */
  readonly machines: ReadonlyArray<EnvironmentId>;
  readonly query: string;
  /** One automation, as the inbox links to it. */
  readonly only: { readonly env: string | undefined; readonly id: string } | null;
}) {
  const { only, query, show } = asked;
  const view = useSpaceView();
  const all = useAutomations();
  // Before the lists made below: React Compiler memoizes nothing that a hook call splits.
  const everyProposal = useAutomationProposals();
  const everyCode = useCodeWorkflows();
  const everyStopped = useStoppedWorkflowEnvironmentIds();
  const { environments: known } = useEnvironments();
  const isServerHere = (id: EnvironmentId) => isServerInOpenSpace(view, id);
  const read = {
    ...all,
    entries: all.entries.filter(({ environmentId, automation }) =>
      isInOpenSpace(view, spaceRefsOfAutomation(view, environmentId, automation)),
    ),
    environments: all.environments.filter(isServerHere),
    off: all.off.filter(isServerHere),
    stopped: all.stopped.filter(isServerHere),
    unread: all.unread.filter(({ environmentId }) => isServerHere(environmentId)),
  };
  const { entries, environments, off, unread } = read;
  const proposals = everyProposal.filter(({ environmentId, proposal }) =>
    isInOpenSpace(view, spaceRefOfBot(view, environmentId, proposal.botId)),
  );
  // What a project's files define says of no space that it is its own: the default one shows it.
  const isCodeHere = (id: EnvironmentId) => isInOpenSpace(view, defaultSpaceRef(view, id));
  const codeOf = everyCode.filter(({ environmentId }) => isCodeHere(environmentId));
  const stoppedFiles = everyStopped.filter(isCodeHere);
  /** Every machine something of this page is on. */
  const places = [
    ...new Set([...environments, ...off, ...codeOf.map(({ environmentId }) => environmentId)]),
  ];
  // A machine chosen in another space would leave nothing to see, nor a way to choose again.
  const machines =
    view.open === null ? asked.machines : asked.machines.filter((id) => places.includes(id));
  // ponytail: templates and the empty card go to the first server; a choice when several matters.
  const home = environments[0];
  const labelOf = (id: EnvironmentId) =>
    known.find((environment) => environment.environmentId === id)?.label ?? id;
  const words = query.trim().toLocaleLowerCase();
  const isShown = ({ environmentId, automation }: EnvironmentAutomation) =>
    (only === null || (automation.id === only.id && environmentId === only.env)) &&
    (machines.length === 0 || machines.includes(environmentId)) &&
    (show === "all" || (show === "active" ? automation.enabled : isPaused(automation))) &&
    automation.name.toLocaleLowerCase().includes(words);
  const shown = entries.filter(isShown);
  // Nothing pauses one alone, and the inbox links to none of them.
  const code =
    show === "paused" || only !== null
      ? []
      : codeOf
          .filter(({ environmentId }) => machines.length === 0 || machines.includes(environmentId))
          .flatMap(({ environmentId, hasLatestRuns, workflows }) =>
            workflows
              .filter(({ workflow }) => workflow.name.toLocaleLowerCase().includes(words))
              .map((each) => ({ environmentId, hasLatestRuns, code: each })),
          );
  // Its projects are not known either: a template would say that it has none.
  const isHomeUnread = unread.some((each) => each.environmentId === home && !each.isListed);
  const hasCode = codeOf.some(({ workflows }) => workflows.length > 0);
  const isCodeRead = codeOf.every(({ state }) => state !== "loading");
  const isSeveral = new Set([...places, ...stoppedFiles]).size > 1;
  // Never among what is active or paused: it is about files, whatever they define.
  const withFiles =
    show !== "all" || only !== null || words !== ""
      ? []
      : [
          ...codeOf
            // An older server does not say what is in its folder: what it defines tells of files.
            .filter(({ hasFilesReview, workflows }) => hasFilesReview || workflows.length > 0)
            .map(({ environmentId, hasFilesReview }) => ({
              environmentId,
              hasReview: hasFilesReview,
              isAllowed: true,
            })),
          ...stoppedFiles.map((environmentId) => ({
            environmentId,
            hasReview: true,
            isAllowed: false,
          })),
        ].filter(({ environmentId }) => machines.length === 0 || machines.includes(environmentId));
  const isListed = shown.length + code.length > 0;
  // The inbox links to one automation: what waits beside it is not what it is about.
  const toReview =
    show !== "all" || only !== null
      ? []
      : proposals.filter(
          ({ environmentId, proposal }) =>
            (machines.length === 0 || machines.includes(environmentId)) &&
            proposal.name.toLocaleLowerCase().includes(words),
        );

  return {
    ...read,
    code,
    codeOf,
    /**
     * What pausing all, and undoing it, is for: in one space, every machine, whichever the space is
     * on and the filter shows. Null while the page shows them all: what it shows is then meant.
     */
    everywhere:
      view.open === null
        ? null
        : {
            machines: all.environments,
            /** Out of reach: nothing can be paused there. */
            away: known.flatMap((each) =>
              each.entry.enabled && each.connection.phase !== "connected" ? [each.label] : [],
            ),
          },
    everyEntry: all.entries,
    everyCode,
    hasCode,
    home,
    isCodeRead,
    isHomeUnread,
    isListed,
    isSeveral,
    isShown,
    labelOf,
    machines,
    places,
    proposals,
    shown,
    toReview,
    withFiles,
  };
}
