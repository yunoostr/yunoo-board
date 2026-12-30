import {
  createFilesystemEnvironmentAtoms,
  resolveFilesystemReadAccess,
} from "@yunoo/client-runtime/state/filesystem";
import type { EnvironmentId } from "@yunoo/contracts";
import { useMessages } from "gt-react-native";

import { connectionAtomRuntime } from "../connection/runtime";
import { useEnvironmentPresentation } from "./presentation";
import { useEnvironmentQuery } from "./query";
import { environmentSession } from "./session";

export const filesystemEnvironment = createFilesystemEnvironmentAtoms(connectionAtomRuntime);

/** Whether this phone may read the environment's files, and why not while it cannot. */
export function useFilesystemReadAccess(environmentId: EnvironmentId) {
  const session = useEnvironmentQuery(environmentSession.sessionStateAtom(environmentId));
  const environment = useEnvironmentPresentation(environmentId);
  return resolveFilesystemReadAccess(
    {
      isCatalogReady: environment.isReady,
      connection: environment.presentation?.connection ?? null,
      session: session.data,
      sessionError: session.error,
    },
    useMessages(),
  );
}
