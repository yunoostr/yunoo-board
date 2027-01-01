import {
  type AuthEnvironmentScope,
  AuthOrchestrationOperateScope,
  AuthSourceControlWriteScope,
  AuthTerminalOperateScope,
} from "@yunoo/contracts";

/**
 * Whether a session only reads. What it asks about then stays within the projects it can see:
 * the host accounts the server is signed in to can read more than that.
 */
export const isReaderSession = (granted: Iterable<AuthEnvironmentScope>) => {
  const scopes = new Set(granted);
  return !(
    scopes.has(AuthOrchestrationOperateScope) ||
    scopes.has(AuthTerminalOperateScope) ||
    scopes.has(AuthSourceControlWriteScope)
  );
};
