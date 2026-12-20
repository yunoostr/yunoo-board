import { runAtomCommand } from "@yunoo/client-runtime/state/runtime";
import type { PushKinds } from "@yunoo/contracts";

import { appAtomRegistry } from "../../state/atom-registry";
import { connectedEnvironmentIdsAtom } from "../../state/presentation";
import { pushEnvironment } from "../../state/push";
import { sendPushKinds } from "./pushKinds";
import { getExpoPushToken } from "./pushRegistrationRuntime";

/**
 * Tells every environment that answers which notifications to send this phone. An environment
 * that does not answer is told when it returns, by the registration; false when one refused now.
 */
export async function setPushKinds(kinds: PushKinds, previous: PushKinds): Promise<boolean> {
  const environmentIds = appAtomRegistry.get(connectedEnvironmentIdsAtom);
  if (environmentIds.length === 0) return true;
  const token = await getExpoPushToken();
  // No token, so no environment holds this phone yet: registering sends the saved choice.
  if (token === null) return true;
  return sendPushKinds({
    kinds,
    previous,
    environmentIds,
    send: async (environmentId, sent) => {
      const result = await runAtomCommand(
        appAtomRegistry,
        pushEnvironment.setKinds,
        { environmentId, input: { token, kinds: sent } },
        { reportFailure: false },
      );
      return result._tag === "Success";
    },
  });
}
