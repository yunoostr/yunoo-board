import { AuthProvidersManageScope, type EnvironmentId } from "@yunoo/contracts";
import { useGT } from "gt-react";
import { createContext, type ReactNode, use, useState } from "react";

import { useEnvironment } from "~/state/environments";
import { useEnvironmentScope } from "~/state/session";
import { ConnectComposioDialog } from "../../composio/ConnectComposioDialog";
import { toastManager } from "../../ui/toast";

type ComposioMode = "connect" | "change";

const ComposioEntry = createContext<((mode: ComposioMode) => void) | null>(null);

/**
 * Holds the Composio window above the lists: the button that opens it goes away once the key works,
 * and the window stays to show the apps.
 */
export function AppEntryPoints(props: {
  readonly environmentId: EnvironmentId | null;
  readonly children: ReactNode;
}) {
  const { environmentId } = props;
  const environment = useEnvironment(environmentId);
  const canManage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const [mode, setMode] = useState<ComposioMode | null>(null);
  const takesKey =
    canManage && environment?.serverConfig?.environment.capabilities.composioKey === true;
  return (
    <ComposioEntry value={takesKey ? setMode : null}>
      {props.children}
      {mode === null || environment === null ? null : (
        <ConnectComposioDialog
          key={environment.environmentId}
          environmentId={environment.environmentId}
          environmentLabel={environment.label}
          mode={mode}
          onClose={() => setMode(null)}
        />
      )}
    </ComposioEntry>
  );
}

/**
 * Where the Atelier's app rows and buttons lead. Connecting an app again and an app's own page are
 * not built yet: each has its one place here.
 */
export function useAppEntryPoints(): {
  /** Null for whoever may not change the key. */
  readonly connectComposio: ((mode: ComposioMode) => void) | null;
  readonly reconnect: (slug: string) => void;
} {
  const gt = useGT();
  const connectComposio = use(ComposioEntry);
  const notYet = () => {
    toastManager.add({
      type: "info",
      title: gt`Not available yet`,
      description: gt`Connecting apps from the Atelier is still being built.`,
    });
  };
  return { connectComposio, reconnect: notYet };
}
