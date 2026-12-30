import { useAtomValue } from "@effect/atom-react";
import { type AtelierApp, atelierApps, yunooConnections } from "@yunoo/client-runtime/atelier/apps";
import { type AtelierServer, mcpServerLabel } from "@yunoo/client-runtime/atelier/servers";
import { completeBotLayout } from "@yunoo/client-runtime/state/bots";
import {
  type AppAccount,
  type AppAccounts,
  type AppsProblem,
  type AppTroubles,
  AuthProvidersManageScope,
  AuthSettingsWriteScope,
  type Bot,
  type BotLayout,
  EnvironmentId,
  isManagedSettingPath,
} from "@yunoo/contracts";
import { useEffect, useEffectEvent } from "react";

import { appEnvironment } from "../../state/apps";
import { useAssetUrlState } from "../../state/assets";
import { botEnvironmentsAtom } from "../../state/bot-directory";
import { botEnvironment } from "../../state/bots";
import { useEnvironmentServerConfig } from "../../state/entities";
import { issueTrackerEnvironment } from "../../state/issueTrackers";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { sourceControlEnvironment } from "../../state/sourceControl";
import { useRefreshOnReturn } from "../useRefreshOnReturn";
import { useKnownApps } from "./useKnownApps";

/** Never a machine's: what is asked of it is never allowed. */
const NO_ENVIRONMENT = EnvironmentId.make("none");
const LOGOS = { _tag: "app-logos" } as const;
const NO_LAYOUT: BotLayout = { ungrouped: [], groups: [] };
const NO_BOTS: ReadonlyArray<Bot> = [];
const NO_ACCOUNTS: ReadonlyArray<AppAccount> = [];
const NO_APPS: ReadonlyArray<AtelierApp> = [];

/** Without a key that works, there is no catalog to ask for. */
export const withoutKey = (problem: AppsProblem | null | undefined) =>
  problem === "no-key" || problem === "rejected-key";

/** The bots of one machine in the owner's order, with their settings: as the server says them now. */
export function useMachineBots(environmentId: EnvironmentId) {
  const query = useEnvironmentQuery(botEnvironment.list({ environmentId, input: {} }));
  const machine = useAtomValue(botEnvironmentsAtom).find(
    (each) => each.environmentId === environmentId,
  );
  const bots = query.data ?? NO_BOTS;
  const byId = new Map(bots.map((bot) => [bot.id, bot]));
  const layout = completeBotLayout(bots, machine?.layout ?? NO_LAYOUT);
  return {
    bots: [...layout.ungrouped, ...layout.groups.flatMap(({ botIds }) => botIds)].flatMap(
      (id) => byId.get(id) ?? [],
    ),
    loaded: query.data !== null,
    error: query.error,
  };
}

/** Whether the Atelier shows apps: the server knows them, the setting is on, and this is the owner. */
export function useAppsShown(environmentId: EnvironmentId | null): boolean {
  const canWrite = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const config = useEnvironmentServerConfig(environmentId);
  return (
    canWrite &&
    config?.environment.capabilities.apps === true &&
    config.settings.appsEnabled === true
  );
}

/** Whether the accounts read already say what the server now tells. */
const isTold = (accounts: AppAccounts, troubles: AppTroubles) => {
  const lost = accounts.accounts.filter((account) => account.status !== "connected");
  return (
    (accounts.pausedAt ?? null) === (troubles.pause?.at ?? null) &&
    lost.length === troubles.lost.length &&
    lost.every((account) => troubles.lost.some((each) => each.id === account.id))
  );
};

/** Reads the accounts again when a bot's call, or another device, found one lost or back. */
function useRefreshOnTrouble(
  environmentId: EnvironmentId | null,
  accounts: AppAccounts | null,
  refresh: () => void,
) {
  const config = useEnvironmentServerConfig(environmentId);
  const isTelling = environmentId !== null && config?.environment.capabilities.appTroubles === true;
  const { data } = useEnvironmentQuery(
    isTelling ? appEnvironment.troubles({ environmentId, input: {} }) : null,
  );
  const compare = useEffectEvent((troubles: AppTroubles) => {
    if (accounts !== null && !isTold(accounts, troubles)) refresh();
  });
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the server says a connection was lost or is back: the list that shows it is read again
  useEffect(() => {
    if (data !== null) compare(data);
  }, [data]);
}

export interface AtelierAppsView {
  readonly own: ReadonlyArray<AtelierApp>;
  readonly others: ReadonlyArray<AtelierApp>;
  /** The accounts connected through Composio, and what tells one answer from the next. */
  readonly accounts: ReadonlyArray<AppAccount>;
  readonly refreshAccounts: () => void;
  /** Since when every app is cut: no bot can use them. */
  readonly cutAt: string | null;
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

/** The apps of one machine, connected or not; asks for nothing when null. */
export function useAtelierApps(environmentId: EnvironmentId | null): AtelierAppsView {
  const target = environmentId === null ? null : { environmentId, input: {} };
  const known = useKnownApps();
  const keepsHistory =
    useEnvironmentServerConfig(environmentId)?.environment.capabilities.appHistory === true;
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
  const status = useEnvironmentQuery(
    target === null || !keepsHistory ? null : appEnvironment.status(target),
  );
  const logoUrl = useAssetUrlState(target === null || !wantsCatalog ? null : environmentId, LOGOS);
  const refreshConnections = () => {
    accounts.refresh();
    trackers.refresh();
    hosts.refresh();
  };
  useRefreshOnReturn(() => {
    if (target !== null) refreshConnections();
  });
  useRefreshOnTrouble(environmentId, accounts.data, accounts.refresh);
  const { own, others } = atelierApps({
    catalog: catalog.data?.apps ?? [],
    accounts: accounts.data?.accounts ?? NO_ACCOUNTS,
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
    // The best known apps need no server to be named: they are left out here when nothing is asked.
    own: target === null ? NO_APPS : own,
    others: target === null ? NO_APPS : others,
    accounts: accounts.data?.accounts ?? NO_ACCOUNTS,
    refreshAccounts: accounts.refresh,
    cutAt: status.data?.cutAt ?? null,
    ownLoaded:
      (!keepsHistory || status.data !== null || status.error !== null) &&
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

/** Whether this device may connect accounts on the machine: the same rule as on the computer. */
export function useCanSignIn(environmentId: EnvironmentId): boolean {
  const canManage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const config = useEnvironmentServerConfig(environmentId);
  return canManage && config?.environment.capabilities.appSignIn === true;
}

/** The servers added by hand to a machine: the same ones as in its settings; none when null. */
export function useAtelierServers(environmentId: EnvironmentId | null) {
  const config = useEnvironmentServerConfig(environmentId);
  const known = config?.environment.capabilities.mcpServerAccess === true;
  const configs = config?.settings.mcpServers ?? {};
  const isAsked = known && Object.keys(configs).length > 0;
  const gateway = useEnvironmentQuery(
    isAsked && environmentId !== null
      ? serverEnvironment.mcpGatewayServers({ environmentId, input: {} })
      : null,
  );
  const canWrite = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const canChoose = useAtomValue(
    serverEnvironment.setMcpServerAccess.permissionAtom(environmentId ?? NO_ENVIRONMENT),
  );
  const statuses = new Map(gateway.data?.servers.map((server) => [server.name, server]));
  const policy = config?.managedPolicy;
  return {
    /** False on a machine that can't keep a server for some bots: its settings still have them. */
    known,
    loaded: config !== null,
    servers: known
      ? Object.entries(configs)
          .map(([name, server]): AtelierServer => ({
            name,
            label: mcpServerLabel(name, server),
            config: server,
            status: statuses.get(name),
          }))
          .sort((left, right) => left.label.localeCompare(right.label))
      : [],
    checking: isAsked && gateway.data === null && gateway.error === null,
    refresh: gateway.refresh,
    canEdit: canWrite && canChoose,
    /** The organization that keeps this server as it is, if one does. */
    managedBy: (name: string) =>
      policy !== undefined && isManagedSettingPath(policy, `mcpServers.${name}`)
        ? policy.organization
        : null,
  };
}

/**
 * What the Atelier of a machine holds beside its skills: its apps, and the servers added by hand.
 * Neither shows while the apps are turned off or for whoever may not change the settings, as on the
 * computer.
 */
export function useAtelierShown(environmentId: EnvironmentId) {
  const appsShown = useAppsShown(environmentId);
  const asked = appsShown ? environmentId : null;
  return { appsShown, apps: useAtelierApps(asked), servers: useAtelierServers(asked) };
}
