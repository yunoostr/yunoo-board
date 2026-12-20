import type { EnvironmentProject } from "@yunoo/client-runtime/state/shell";
import type { ModelSelection, RuntimeMode } from "@yunoo/contracts";

import { useNowMinuteMs } from "../../lib/clock";
import { groupByProvider, serverConfigForCwd } from "../../lib/modelOptions";
import { useStickyComposerModelSelection } from "../../state/use-composer-drafts";
import { resolveNewTaskModel } from "../threads/new-task-model";
import { resolveNewThreadRuntimeMode } from "../threads/thread-settings-options";
import { useNewTaskProjectDefaults } from "../threads/use-new-task-project-defaults";

/** The agent a thread opened from the "New chat" sheet starts with, and the choices for it. */
export function useNewChatAgent(
  project: EnvironmentProject | null,
  picked: { readonly model: ModelSelection | null; readonly runtimeMode: RuntimeMode | null },
) {
  const defaults = useNewTaskProjectDefaults(project);
  const sticky = useStickyComposerModelSelection();
  const now = useNowMinuteMs();
  const config = serverConfigForCwd(defaults.serverConfig, project?.workspaceRoot || null);
  const { selectedModel, modelOptions } = resolveNewTaskModel({
    config: config ?? null,
    projectId: project?.id ?? null,
    draftSelection: picked.model,
    projectDefaultSelection: defaults.projectSettings.settings.defaultModelSelection,
    stickySelection: sticky,
    now,
  });
  const option =
    modelOptions.find(
      (candidate) =>
        selectedModel !== null &&
        candidate.selection.instanceId === selectedModel.instanceId &&
        candidate.selection.model === selectedModel.model,
    ) ?? null;
  const runtimeMode = resolveNewThreadRuntimeMode(
    picked.runtimeMode ?? undefined,
    defaults.projectSettings.settings.defaultRuntimeMode,
    config?.managedPolicy,
  );
  return {
    selectedModel,
    runtimeMode,
    option,
    providerGroups: groupByProvider(modelOptions),
    label: option === null ? null : `${option.providerLabel} · ${option.label}`,
  };
}
