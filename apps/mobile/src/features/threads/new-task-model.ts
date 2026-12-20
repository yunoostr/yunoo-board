import type { ModelSelection, ProjectId, ServerConfig } from "@yunoo/contracts";
import { resolveNewThreadModelSelection } from "@yunoo/shared/usageLimits";

import {
  buildModelOptions,
  resolveDefaultableModelSelection,
  resolveNewTaskModelSelection,
  resolveSelectableModelSelection,
} from "../../lib/modelOptions";

/**
 * The agent a new task starts with, and the choices around it: what the draft holds, else the
 * project's default, else the last one picked. Shared by the draft and the "New chat" sheet so
 * both show the same one.
 */
export function resolveNewTaskModel(input: {
  readonly config: ServerConfig | null;
  readonly projectId: ProjectId | null;
  readonly draftSelection: ModelSelection | null;
  readonly projectDefaultSelection: ModelSelection | null;
  readonly stickySelection: ModelSelection | null;
  readonly now: number;
}) {
  const { config, projectId } = input;
  // Antigravity keeps unavailable selections so sign-out or a catalog change
  // cannot switch the user's model.
  const draft = resolveSelectableModelSelection(config, input.draftSelection, projectId);
  const projectDefault = resolveDefaultableModelSelection(
    config,
    input.projectDefaultSelection,
    projectId,
  );
  const sticky = resolveDefaultableModelSelection(config, input.stickySelection, projectId);
  const modelOptions = buildModelOptions(
    config,
    draft ?? projectDefault ?? sticky,
    undefined,
    projectId,
  );
  const defaultSelection = resolveNewTaskModelSelection({
    draftSelection: draft,
    projectDefaultSelection: projectDefault,
    stickySelection: sticky,
    modelOptions,
  });
  const selectedModel = resolveNewThreadModelSelection({
    defaultSelection,
    explicitSelection: draft ?? (projectDefault ? null : sticky),
    fallbackSelection: config?.settings.fallbackModelSelection ?? null,
    providers: config?.providers ?? [],
    ...(config ? { settings: config.settings } : {}),
    projectId,
    now: input.now,
  }).selection;
  return { selectedModel, modelOptions };
}
