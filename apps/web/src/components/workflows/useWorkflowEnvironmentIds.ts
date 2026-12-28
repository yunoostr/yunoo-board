import { useAtomValue } from "@effect/atom-react";
import { enabledEnvironmentIds } from "@yunoo/client-runtime/state/connections";
import type { EnvironmentId } from "@yunoo/contracts";
import { Atom } from "effect/reactivity";

import { environmentCatalog } from "../../connection/catalog";
import {
  environmentPresentations,
  environmentSummaries,
  environmentUnreachableAtom,
} from "../../state/presentation";
import { primaryEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { expectsPrimaryEnvironment } from "../../state/shell";
import { environmentStarting } from "./workflowsStartup.logic";

const workflowEnvironmentIdsAtom = Atom.make((get) => {
  const connectedIds = get(environmentSummaries.connectedEnvironmentIdsAtom);
  const configs = get(environmentPresentations.serverConfigsAtom);
  return connectedIds.filter((id) => configs.get(id)?.settings.workflowsEnabled === true);
});

const environmentStartingAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => {
    const presentation = get(environmentPresentations.presentationAtom(environmentId));
    return environmentStarting({
      phase: presentation?.connection.phase ?? null,
      unreachable: get(environmentUnreachableAtom(environmentId)),
      hasServerConfig: presentation?.serverConfig != null,
      // Counted from when this page first reads it, which is as long as an open editor has been up.
      connectedBefore: get(environmentCatalog.sessionGenerationAtom(environmentId)) > 0,
    });
  }),
);

const workflowsStartingAtom = Atom.family((asked: EnvironmentId | null) =>
  Atom.make((get) => {
    if (asked !== null) return get(environmentStartingAtom(asked));
    if (get(workflowEnvironmentIdsAtom).length > 0) return false;
    const catalog = get(environmentCatalog.catalogValueAtom);
    if (!catalog.isReady) return true;
    if (expectsPrimaryEnvironment() && get(primaryEnvironmentIdAtom) === null) return true;
    return Array.from(enabledEnvironmentIds(catalog)).some((id) =>
      get(environmentStartingAtom(id)),
    );
  }),
);

/** The connected environments with workflow files to show: they run, or a person can allow them. */
const workflowFilesEnvironmentIdsAtom = Atom.make((get) => {
  const configs = get(environmentPresentations.serverConfigsAtom);
  return get(environmentSummaries.connectedEnvironmentIdsAtom).filter((id) => {
    const config = configs.get(id);
    return (
      config?.settings.workflowsEnabled === true ||
      config?.environment.capabilities.workflowFilesConsent === true
    );
  });
});

export function useWorkflowFilesEnvironmentIds(): ReadonlyArray<EnvironmentId> {
  return useAtomValue(workflowFilesEnvironmentIdsAtom);
}

/** The environment whose files open when none is named: one that runs them first, then the main one. */
const workflowFilesEnvironmentIdAtom = Atom.make((get): EnvironmentId | null => {
  const primary = get(primaryEnvironmentIdAtom);
  const running = get(workflowEnvironmentIdsAtom);
  const ids = running.length > 0 ? running : get(workflowFilesEnvironmentIdsAtom);
  return ids.find((id) => id === primary) ?? ids[0] ?? null;
});

export function useWorkflowFilesEnvironmentId(): EnvironmentId | null {
  return useAtomValue(workflowFilesEnvironmentIdAtom);
}

/** The connected environments whose server runs workflow files. */
export function useWorkflowEnvironmentIds(): ReadonlyArray<EnvironmentId> {
  return useAtomValue(workflowEnvironmentIdsAtom);
}

/**
 * Whether the app is still starting up for `asked`, or with none asked for any environment that
 * could have workflows: until then the page cannot say one is away or has workflows off.
 */
export function useWorkflowsStarting(asked: EnvironmentId | null): boolean {
  return useAtomValue(workflowsStartingAtom(asked));
}
