import {
  type AppAccount,
  type AppsProblem,
  AuthSettingsWriteScope,
  type EnvironmentId,
} from "@yunoo/contracts";

import { useAssetUrlState } from "~/assets/assetUrls";
import { useLiveRefresh } from "~/hooks/useLiveRefresh";
import { appEnvironment } from "~/state/apps";
import { useServerConfigs } from "~/state/entities";
import { issueTrackerEnvironment } from "~/state/issueTrackers";
import { useEnvironmentQuery } from "~/state/query";
import { useEnvironmentScope } from "~/state/session";
import { sourceControlEnvironment } from "~/state/sourceControl";
import { type AtelierApp, atelierApps, yunooConnections } from "./atelierApps.logic";
import { useKnownApps } from "./knownApps";
import { useRefreshOnTrouble } from "./useAppTroubles";
import { type AppsCut, useAppsCut } from "./useAppsCut";

const LOGOS = { _tag: "app-logos" } as const;

/** Without a key that works, there is no catalog to ask for. */
export const withoutKey = (problem: AppsProblem | null | undefined) =>
  problem === "no-key" || problem === "rejected-key";

/** Whether the Atelier shows apps: the server knows them, the setting is on, and this is the owner. */
export function useAppsShown(environmentId: EnvironmentId | null): boolean {
  const configs = useServerConfigs();
  const canWrite = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const config = environmentId === null ? undefined : configs.get(environmentId);
  return (
    canWrite &&
    config?.environment.capabilities.apps === true &&
    config.settings.appsEnabled === true
  );
}

export interface AtelierAppsView {
  readonly own: ReadonlyArray<AtelierApp>;
  readonly others: ReadonlyArray<AtelierApp>;
  /** The accounts connected through Composio, and when they were read. */
  readonly accounts: ReadonlyArray<AppAccount>;
  readonly accountsReadAt: number;
  readonly refreshAccounts: () => void;
  /** Set while every app is cut: no bot can use them. */
  readonly cut: AppsCut | null;
  /** False while what is connected is still being read: an app may be missing from `own`. */
  readonly ownLoaded: boolean;
  /** False until Composio's own catalog is there: `others` holds only the best known apps. */
  readonly wholeCatalog: boolean;
  readonly catalogLoading: boolean;
  readonly problem: AppsProblem | null;
  /** The apps could not be read at all; what to say about it. */
  readonly error: string | null;
  /** The address of any app's logo, to complete with its slug. */
  readonly logos: string | null;
  readonly refresh: () => void;
}

/** The apps of one environment, connected or not; asks for nothing when null. */
export function useAtelierApps(environmentId: EnvironmentId | null): AtelierAppsView {
  const target = environmentId === null ? null : { environmentId, input: {} };
  const known = useKnownApps();
  const accounts = useEnvironmentQuery(target === null ? null : appEnvironment.accounts(target));
  const wantsCatalog =
    accounts.data === null ? accounts.error !== null : !withoutKey(accounts.data.problem);
  const catalog = useEnvironmentQuery(
    target === null || !wantsCatalog ? null : appEnvironment.catalog(target),
  );
  const trackers = useEnvironmentQuery(
    target === null ? null : issueTrackerEnvironment.connections(target),
  );
  const hosts = useEnvironmentQuery(
    target === null ? null : sourceControlEnvironment.discovery(target),
  );
  const status = useAppsCut(environmentId);
  const logoUrl = useAssetUrlState(target === null || !wantsCatalog ? null : environmentId, LOGOS);
  const refreshConnections = () => {
    accounts.refresh();
    trackers.refresh();
    hosts.refresh();
  };
  // Connected in Yunoo's settings or at the provider: coming back to the window reads it again.
  useLiveRefresh(
    accounts.isPending || trackers.isPending || hosts.isPending ? null : refreshConnections,
    {
      enabled: target !== null,
      key: `atelier-apps:${environmentId ?? ""}`,
      intervalMs: null,
      refreshOnShow: true,
    },
  );
  useRefreshOnTrouble(environmentId, accounts.data, accounts.refresh);
  const { own, others } = atelierApps({
    catalog: catalog.data?.apps ?? [],
    accounts: accounts.data?.accounts ?? [],
    yunoo: yunooConnections({ trackers: trackers.data, hosts: hosts.data }),
    known,
    paused:
      accounts.data?.problem === "rejected-key"
        ? "key"
        : accounts.data?.pausedAt === undefined
          ? null
          : "plan",
  });
  const logos = logoUrl._tag === "Success" ? logoUrl.url : null;
  return {
    own,
    others,
    accounts: accounts.data?.accounts ?? [],
    accountsReadAt: accounts.dataUpdatedAt,
    refreshAccounts: accounts.refresh,
    cut: status.cut,
    ownLoaded:
      status.loaded &&
      (accounts.data !== null || accounts.error !== null) &&
      (trackers.data !== null || trackers.error !== null) &&
      (hosts.data !== null || hosts.error !== null),
    wholeCatalog: (catalog.data?.apps.length ?? 0) > 0,
    catalogLoading: catalog.data === null && catalog.error === null && wantsCatalog,
    problem:
      accounts.data?.problem ??
      catalog.data?.problem ??
      (catalog.error === null ? null : "unavailable"),
    error: accounts.error,
    logos: logos === null ? null : logos.slice(0, logos.lastIndexOf("/") + 1),
    refresh: () => {
      refreshConnections();
      if (wantsCatalog) catalog.refresh();
    },
  };
}
