import { useAtomValue } from "@effect/atom-react";
import {
  type EnvironmentAppTroubles,
  readAppTroubles,
  tellsAppTroubles,
} from "@yunoo/client-runtime/state/appTroubles";
import { AsyncResult, Atom } from "effect/reactivity";

import { appEnvironment } from "./apps";
import { environmentPresentations, environmentSummaries } from "./presentation";

/** What stops bots from using their apps, on every connected server that tells it. */
export const appTroublesAtom = Atom.make((get): EnvironmentAppTroubles => {
  const configs = get(environmentPresentations.serverConfigsAtom);
  return readAppTroubles(
    get(environmentSummaries.connectedEnvironmentIdsAtom).flatMap((environmentId) => {
      const config = configs.get(environmentId);
      if (config === undefined || !tellsAppTroubles(config)) return [];
      const live = get(appEnvironment.troubles({ environmentId, input: {} }));
      const troubles = AsyncResult.getOrElse(live, () => null);
      return [{ environmentId, troubles, hasFailed: live._tag === "Failure" }];
    }),
  );
}).pipe(Atom.withLabel("web-app-troubles"));

export function useAppTroubles(): EnvironmentAppTroubles {
  return useAtomValue(appTroublesAtom);
}
