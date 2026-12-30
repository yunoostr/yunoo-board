import type { DesignElement } from "@yunoo/contracts";
import { useGT } from "gt-react";

import { layerName } from "../designText";

/** What a screen is called where links and a trial name it. */
export function useScreenName() {
  const gt = useGT();
  return (screen: DesignElement) => layerName(screen) ?? gt`Untitled`;
}
