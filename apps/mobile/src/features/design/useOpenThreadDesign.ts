import { useNavigation } from "@react-navigation/native";
import { scopeProjectRef, scopeThreadRef } from "@yunoo/client-runtime/environment";
import { designAvailability } from "@yunoo/client-runtime/state/design-availability";
import type { DesignTarget, EnvironmentId, ThreadId } from "@yunoo/contracts";

import { useEnvironmentServerConfig, useProject, useQuietThreadShell } from "../../state/entities";

/**
 * Opens the design that a thread draws in: its project's, or its own without a project. Null where
 * there is none to open.
 */
export function useOpenThreadDesign(
  environmentId: EnvironmentId,
  threadId: ThreadId | null,
): (() => void) | null {
  const navigation = useNavigation();
  const thread = useQuietThreadShell(
    threadId === null ? null : scopeThreadRef(environmentId, threadId),
  );
  const project = useProject(
    thread === null ? null : scopeProjectRef(environmentId, thread.projectId),
  );
  const state = designAvailability(useEnvironmentServerConfig(environmentId));
  if (state !== "on" || threadId === null || project === null) return null;
  const target: DesignTarget = project.isScratch
    ? { type: "thread", threadId }
    : { type: "project", projectId: project.id };
  return () => navigation.navigate("Design", { environmentId, target, threadId });
}
