import { LEGACY_T3_PROJECT_FILE_NAME, T3_PROJECT_FILE_NAME } from "@yunoo/contracts";
import * as Effect from "effect/Effect";

const warnedRoots = new Set<string>();

export const warnLegacyProjectFile = (workspaceRoot: string) => {
  if (warnedRoots.has(workspaceRoot)) return Effect.void;
  warnedRoots.add(workspaceRoot);
  return Effect.logWarning(
    `${LEGACY_T3_PROJECT_FILE_NAME} is deprecated and read only while ${T3_PROJECT_FILE_NAME} is absent. Rename it to ${T3_PROJECT_FILE_NAME}.`,
    { workspaceRoot },
  );
};
