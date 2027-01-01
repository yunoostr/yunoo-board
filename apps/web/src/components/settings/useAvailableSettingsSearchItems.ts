import { useMessages } from "gt-react";
import { hasFeatureFlag } from "@yunoo/client-runtime/state/server";
import { AuthEnvironmentMaintainScope } from "@yunoo/contracts";

import { isElectron } from "~/env";
import { isLocalEnvironmentDisabled } from "~/localEnvironment";
import { desktopWslStateAtom } from "~/state/desktopWslState";
import {
  type EnvironmentPresentation,
  useEnvironments,
  usePrimaryEnvironmentId,
} from "~/state/environments";
import { usePeerLinkHosts } from "~/state/peerLinks";
import { useEnvironmentQuery } from "~/state/query";
import { useEnvironmentScope } from "~/state/session";
import { isWslSettingsRowVisible } from "./ConnectionsSettings.logic";
import { isProviderSettingsEnvironmentAvailable } from "./ProviderSettingsPanel.logic";
import {
  filterAvailableSettingsSearchItems,
  getThreadAutoSettlementSearchAvailability,
} from "./settingsSearch";

/** Any environment whose server enables secret providers; gates the Secrets page, nav and search. */
export function useHasSecretProvidersEnvironment() {
  const { environments } = useEnvironments();
  return environments.some((environment) =>
    hasFeatureFlag(environment.serverConfig, "secretProviders"),
  );
}

/** Whether the Secrets page has nothing to show; as `hidesComposio`, not before that is known. */
export const hidesSecrets = (
  environments: ReadonlyArray<Pick<EnvironmentPresentation, "serverConfig">>,
) =>
  environments.length > 0 &&
  environments.every(
    (environment) =>
      environment.serverConfig !== null &&
      !hasFeatureFlag(environment.serverConfig, "secretProviders"),
  );

/** Any environment with the Labs MCP gateway on; gates the Tools page, nav and search. */
export function useHasMcpGatewayEnvironment() {
  const { environments } = useEnvironments();
  return environments.some(
    (environment) => environment.serverConfig?.settings.mcpGatewayEnabled === true,
  );
}

/** Whether the server manages a Composio key and has apps turned on. */
export const managesComposio = (environment: Pick<EnvironmentPresentation, "serverConfig">) =>
  environment.serverConfig?.environment.capabilities.composioKey === true &&
  environment.serverConfig.settings.appsEnabled;

/**
 * Whether the Composio page has nothing to show. Not while an environment has yet to report its
 * settings, nor while the list is still empty, which it is for a moment as the app opens.
 */
export const hidesComposio = (
  environments: ReadonlyArray<Pick<EnvironmentPresentation, "serverConfig">>,
) =>
  environments.length > 0 &&
  environments.every(
    (environment) => environment.serverConfig !== null && !managesComposio(environment),
  );

/**
 * Whether the server lets bots use apps, whatever it knows of their protection: the page says so
 * itself of a server too old for it.
 */
export const usesApps = (environment: Pick<EnvironmentPresentation, "serverConfig">) =>
  environment.serverConfig?.environment.capabilities.apps === true &&
  environment.serverConfig.settings.appsEnabled;

/** Whether the App protection page has nothing to show; as `hidesComposio`, not before it is known. */
export const hidesAppProtection = (
  environments: ReadonlyArray<Pick<EnvironmentPresentation, "serverConfig">>,
) =>
  environments.length > 0 &&
  environments.every((environment) => environment.serverConfig !== null && !usesApps(environment));

/** Any environment where bots use apps; gates the App protection page, nav and search. */
export function useHasAppProtectionEnvironment() {
  const { environments } = useEnvironments();
  return environments.some(usesApps);
}

/** Whether the server keeps keys for bots. */
export const keepsBotSecrets = (environment: Pick<EnvironmentPresentation, "serverConfig">) =>
  environment.serverConfig?.environment.capabilities.botSecrets === true;

/** Whether the Vault page has nothing to show; as `hidesComposio`, not before it is known. */
export const hidesVault = (
  environments: ReadonlyArray<Pick<EnvironmentPresentation, "serverConfig">>,
) =>
  environments.length > 0 &&
  environments.every(
    (environment) => environment.serverConfig !== null && !keepsBotSecrets(environment),
  );

/** Any environment that keeps keys for bots; gates the Vault page, nav and search. */
export function useHasBotSecretsEnvironment() {
  const { environments } = useEnvironments();
  return environments.some(keepsBotSecrets);
}

/** Any environment with apps turned on in Labs; gates the Composio page, nav and search. */
export function useHasComposioEnvironment() {
  const { environments } = useEnvironments();
  return environments.some(managesComposio);
}

export function useAvailableSettingsSearchItems() {
  const { environments } = useEnvironments();
  // Explicit booleans keep flags out of the filter cache so environment updates do not rebuild the list.
  const hasEnvironment =
    environments.some((environment) => environment.serverConfig !== null) === true;
  const hasProviderSettingsEnvironment =
    environments.some((environment) =>
      isProviderSettingsEnvironmentAvailable({
        connectionPhase: environment.connection.phase,
        hasServerConfig: environment.serverConfig !== null,
      }),
    ) === true;
  // Any machine that offers it; the row then shows for a settings scope where all selected ones do.
  const hasFastWorktreeCheckoutEnvironment =
    environments.some(
      (environment) =>
        environment.connection.phase === "connected" &&
        environment.serverConfig?.environment.capabilities.fastWorktreeCheckout === true,
    ) === true;
  const hasSettledThreadDeletion =
    environments.some(
      (environment) =>
        environment.connection.phase === "connected" &&
        environment.serverConfig?.environment.capabilities.settledThreadDeletion === true,
    ) === true;
  const hasAppsEnvironment =
    environments.some(
      (environment) =>
        environment.connection.phase === "connected" &&
        environment.serverConfig?.environment.capabilities.apps === true,
    ) === true;
  const hasDesignEnvironment =
    environments.some(
      (environment) =>
        environment.connection.phase === "connected" &&
        environment.serverConfig?.environment.capabilities.design === true,
    ) === true;
  const hasTextGeneratorsEnvironment =
    environments.some(
      (environment) =>
        environment.serverConfig !== null &&
        environment.serverConfig.managedPolicy?.limits?.providers?.allowedDrivers === undefined,
    ) === true;
  const hasSecretProvidersEnvironment = useHasSecretProvidersEnvironment();
  const hasMcpGatewayEnvironment = useHasMcpGatewayEnvironment();
  const hasComposioEnvironment = useHasComposioEnvironment();
  const hasAppProtectionEnvironment = useHasAppProtectionEnvironment();
  const hasBotSecretsEnvironment = useHasBotSecretsEnvironment();
  const hasThreadAutoSettlement =
    getThreadAutoSettlementSearchAvailability(environments).eligibleEnvironmentIds.length > 0;
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const canMaintain = useEnvironmentScope(primaryEnvironmentId, AuthEnvironmentMaintainScope);
  const hasPeerLinkHost = usePeerLinkHosts().length > 0;
  const localEnvironmentDisabled = isLocalEnvironmentDisabled() === true;
  const canManageLocalBackend = !localEnvironmentDisabled && canMaintain;
  const desktopWsl = useEnvironmentQuery(
    isElectron && canManageLocalBackend ? desktopWslStateAtom : null,
    useMessages(),
  );
  const wslSettingsRowVisible =
    isWslSettingsRowVisible({ state: desktopWsl.data, error: desktopWsl.error }) === true;

  return filterAvailableSettingsSearchItems({
    localEnvironmentDisabled,
    hasEnvironment,
    hasProviderSettingsEnvironment,
    canManageLocalBackend,
    isWslSettingsRowVisible: wslSettingsRowVisible,
    hasThreadAutoSettlement,
    hasSettledThreadDeletion,
    hasPeerLinkHost,
    hasFastWorktreeCheckoutEnvironment,
    hasAppsEnvironment,
    hasDesignEnvironment,
    hasTextGeneratorsEnvironment,
    hasPrimaryEnvironment: primaryEnvironmentId !== null,
    hasSecretProvidersEnvironment,
    hasMcpGatewayEnvironment,
    hasComposioEnvironment,
    hasAppProtectionEnvironment,
    hasBotSecretsEnvironment,
  });
}
