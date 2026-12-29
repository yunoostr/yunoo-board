import { useGT } from "gt-react";

import { toastManager } from "../../ui/toast";

/**
 * Where the Atelier's app rows and buttons lead. Connecting Composio, connecting an app again and an
 * app's own page are not built yet: each has its one place here.
 */
export function useAppEntryPoints(): {
  readonly connectComposio: () => void;
  readonly reconnect: (slug: string) => void;
} {
  const gt = useGT();
  const notYet = () => {
    toastManager.add({
      type: "info",
      title: gt`Not available yet`,
      description: gt`Connecting apps from the Atelier is still being built.`,
    });
  };
  return { connectComposio: notYet, reconnect: notYet };
}
