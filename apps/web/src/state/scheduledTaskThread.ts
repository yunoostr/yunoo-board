import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@yunoo/contracts";

import { useThreadShell } from "./entities";
import { useEnvironmentQuery } from "./query";
import { threadFamilies } from "./threads";

/** The thread a scheduled task goes on in; null for none, and until it is read. */
export function useScheduledTaskThread(environmentId: EnvironmentId, threadId: ThreadId | null) {
  const ref = threadId === null ? null : scopeThreadRef(environmentId, threadId);
  const shell = useThreadShell(ref);
  // The shell can omit older settled threads; their family read still carries the row.
  const family = useEnvironmentQuery(
    ref !== null && shell === null ? threadFamilies.familyAtom(environmentId, ref.threadId) : null,
  );
  return shell ?? family.data?.threads.find((row) => row.id === threadId) ?? null;
}
