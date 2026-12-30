import { type StaticScreenProps, useNavigation } from "@react-navigation/native";
import type { AtelierApp, YunooApp } from "@yunoo/client-runtime/atelier/apps";
import { botsBeyondTheirApps, isProtected } from "@yunoo/client-runtime/state/botProtection";
import {
  type AppAccount,
  AuthProvidersManageScope,
  type Bot,
  EnvironmentId,
  SourceControlProviderKind,
} from "@yunoo/contracts";
import { appAccountOrder } from "@yunoo/shared/appAccountName";
import { part, plural, select, useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { Button } from "../../components/ui/Button";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { appEnvironment } from "../../state/apps";
import { botProtectionEnvironment } from "../../state/botProtection";
import { useEnvironmentServerConfig } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { PageFoot } from "../automations/PageFoot";
import { ND } from "../metrics";
import { NdIcon } from "../NdIcon";
import { NdRow, NdSectionTitle } from "../NdRow";
import { RowFormSurface } from "../rows/RowFormSurface";
import { AppAbilities, YunooAbilities } from "./AppAbilities";
import { AppBots } from "./AppBots";
import { AppLogo } from "./AppLogo";
import { AppsNotices } from "./AppsNotices";
import { SignInFoot, SignInNote } from "./AppSignIn";
import {
  useAccountText,
  useConnectionText,
  useLevelText,
  useNamesText,
  useWithoutText,
} from "./appTexts";
import { AtelierFrame } from "./AtelierFrame";
import { Note, PageSubject } from "./AtelierParts";
import { DisconnectSheet } from "./DisconnectSheet";
import { useAppAccess } from "./useAppAccess";
import { isUnderWay, useAppConnections } from "./useAppConnections";
import {
  type AtelierAppsView,
  useAppsShown,
  useAtelierApps,
  useMachineBots,
  withoutKey,
} from "./useAtelier";

function useStateText() {
  const gt = useGT();
  const wrong = useConnectionText();
  return (app: AtelierApp) =>
    wrong(app) ??
    (app.connection === null
      ? gt({ context: "an app" })`Not connected`
      : gt({ context: "an app" })`Connected`);
}

/** Why no bot can use the account. */
function LostAccount(props: {
  readonly account: AppAccount;
  readonly siblings: ReadonlyArray<AppAccount>;
  readonly bots: ReadonlyArray<Bot>;
  readonly isSigningIn: boolean;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const accountText = useAccountText();
  const without = useWithoutText();
  const { account, siblings } = props;
  if (props.isSigningIn) {
    return (
      <Note tone="text">{gt`Sign in with the same account: your bots keep their access.`}</Note>
    );
  }
  const { lostAt, status } = account;
  const name = siblings.length < 2 ? null : accountText(account.id, siblings);
  const date =
    lostAt === undefined
      ? null
      : new Date(lostAt).toLocaleDateString(locale, { day: "numeric", month: "long" });
  const what =
    date === null
      ? name === null
        ? gt`The connection has ${select({ status }, { expired: "expired", other: "stopped" })}.`
        : gt`The connection of ${{ account: name }} has ${select({ status }, { expired: "expired", other: "stopped" })}.`
      : name === null
        ? gt`The connection has ${select({ status }, { expired: "expired", other: "stopped" })}, seen on ${{ date }}.`
        : gt`The connection of ${{ account: name }} has ${select({ status }, { expired: "expired", other: "stopped" })}, seen on ${{ date }}.`;
  const who = without(
    account.bots.map(({ id }) => id),
    props.bots,
  );
  return <Note tone="warning">{`${what} ${who}`}</Note>;
}

/** That a bot in full access goes beyond what it is given here. */
function FullAccessNote(props: {
  readonly environmentId: EnvironmentId;
  readonly accounts: ReadonlyArray<AppAccount>;
  readonly bots: ReadonlyArray<Bot>;
}) {
  const gt = useGT();
  const names = useNamesText();
  const { environmentId } = props;
  const canManage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const config = useEnvironmentServerConfig(environmentId);
  const { data: state } = useEnvironmentQuery(
    canManage && config?.environment.capabilities.botProtection === true
      ? botProtectionEnvironment.state({ environmentId, input: {} })
      : null,
  );
  const beyond = botsBeyondTheirApps(props.accounts, props.bots).map(({ name }) => name);
  if (state === null || isProtected(state) || beyond.length === 0) return null;
  const list = names.list(beyond);
  return (
    <Note tone="warning">
      {`${gt`${plural(
        { count: beyond.length },
        {
          one: part`${{ names: list }} works in Full access: it can use all your apps, beyond what you give it here.`,
          other: part`${{ names: list }} work in Full access: they can use all your apps, beyond what you give them here.`,
        },
      )}`} ${
        state.setup.turnOn === "none"
          ? gt`Yunoo can’t protect your apps on this computer yet.`
          : gt`You can protect your apps from a computer.`
      }`}
    </Note>
  );
}

/** Which account the page shows, when the app has several. */
function AccountChoice(props: {
  readonly accounts: ReadonlyArray<AppAccount>;
  readonly selected: AppAccount;
  readonly onSelect: (accountId: string) => void;
}) {
  const gt = useGT();
  const accountText = useAccountText();
  const { accounts, selected } = props;
  if (accounts.length < 2) return null;
  return (
    <>
      <NdSectionTitle>{gt`Accounts`}</NdSectionTitle>
      {accounts.map((account) => (
        <NdRow
          key={account.id}
          title={accountText(account.id, accounts) ?? account.id}
          selected={account.id === selected.id}
          trailing={
            account.id === selected.id ? (
              <NdIcon name="checkmark" size={ND.smallIcon} tintColorClassName="accent-nd-text" />
            ) : undefined
          }
          onPress={() => props.onSelect(account.id)}
        />
      ))}
    </>
  );
}

/** How it is connected, where its data goes, and where to read more. */
function Facts(props: { readonly app: AtelierApp; readonly account: AppAccount | undefined }) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const accountText = useAccountText();
  const { account, app } = props;
  const { name, site } = app;
  const isYunoo = app.yunoo !== null;
  const label = account === undefined ? null : accountText(account.id, [account]);
  const connectedAt = account === undefined ? null : new Date(account.connectedAt);
  const link = (title: string, url: string) => (
    <NdRow title={title} onPress={() => void tryOpenExternalUrl(url, "external-link")} chevron />
  );
  return (
    <>
      <NdSectionTitle>{gt`More info`}</NdSectionTitle>
      <NdRow
        title={gt`Connection`}
        subtitle={
          isYunoo
            ? gt`In Yunoo`
            : app.needsOwnApp
              ? gt`Through Composio, with your own app`
              : gt`Through Composio`
        }
      />
      <NdRow
        title={gt`Where the data goes`}
        subtitle={
          isYunoo
            ? gt`Straight to ${{ name }}.`
            : gt`Through Composio’s servers, then to ${{ name }}.`
        }
      />
      {label === null ? null : <NdRow title={gt`Account`} subtitle={label} />}
      {connectedAt === null || Number.isNaN(connectedAt.getTime()) ? null : (
        <NdRow
          title={gt`Connected on`}
          subtitle={connectedAt.toLocaleDateString(locale, { dateStyle: "long" })}
        />
      )}
      {site === null ? null : link(gt`${{ name }} website`, site)}
      {isYunoo
        ? null
        : link(
            gt`${{ name }} on Composio`,
            `https://composio.dev/toolkits/${encodeURIComponent(app.slug)}`,
          )}
    </>
  );
}

interface AppBodyProps {
  readonly environmentId: EnvironmentId;
  readonly app: AtelierApp;
  readonly view: AtelierAppsView;
}

/** Linear, GitHub and Jira: connected in the settings, and every bot has them. */
function YunooAppBody(props: AppBodyProps & { readonly yunoo: YunooApp }) {
  const gt = useGT();
  const navigation = useNavigation();
  const stateText = useStateText();
  const levels = useLevelText();
  const { app, environmentId, yunoo } = props;
  const { name } = app;
  const openSettings = () =>
    yunoo === "github"
      ? navigation.navigate("SettingsSourceControlProvider", {
          environmentId,
          kind: SourceControlProviderKind.make(yunoo),
        })
      : navigation.navigate("SettingsIssueTracker", { environmentId, tracker: yunoo });
  return (
    <AtelierFrame
      title={name}
      foot={
        app.connection?.state === "connected" ? undefined : (
          <PageFoot>
            <View className="flex-1">
              <Button
                fullWidth
                tone="contrast"
                label={
                  app.connection === null ? gt`Connect in the settings` : gt`Check the connection`
                }
                onPress={openSettings}
              />
            </View>
          </PageFoot>
        )
      }
    >
      <PageSubject
        mark={<AppLogo app={app} logos={props.view.logos} size={ND.emptyFace} />}
        name={name}
        description={app.description}
        state={stateText(app)}
      />
      <Note>
        {gt`Yunoo connects ${{ name }} itself: all your bots have it, and Yunoo’s own pages use the same connection.`}
      </Note>
      <NdSectionTitle>{gt`What it allows`}</NdSectionTitle>
      <YunooAbilities yunoo={yunoo} />
      {app.connection === null ? null : (
        <>
          <NdSectionTitle>{gt`Who can use it`}</NdSectionTitle>
          <NdRow title={gt`All your bots`} trailing={levels.write.label} />
        </>
      )}
      <Facts app={app} account={undefined} />
      <NdRow title={gt`${{ name }} settings`} chevron onPress={openSettings} />
    </AtelierFrame>
  );
}

function ComposioAppBody(props: AppBodyProps) {
  const gt = useGT();
  const stateText = useStateText();
  const accountText = useAccountText();
  const { app, environmentId, view } = props;
  const { name } = app;
  const { bots } = useMachineBots(environmentId);
  const access = useAppAccess(environmentId, view);
  const connections = useAppConnections(environmentId, app, view.refreshAccounts);
  const [accountId, setAccountId] = useState<string | null>(null);
  // Kept while the sheet closes: it stays drawn until it has left the screen.
  const [leaving, setLeaving] = useState<AppAccount | null>(null);
  const [isLeaving, setIsLeaving] = useState(false);
  const accounts = view.accounts
    .filter((account) => account.app === app.slug)
    .sort(appAccountOrder);
  // The account just connected is the one to show, once.
  const [arrived, setArrived] = useState<string | null>(null);
  const latest = connections?.signIns.findLast(
    (each) => each.state === "connected" && accounts.some(({ id }) => id === each.id),
  );
  if (latest !== undefined && latest.id !== arrived) {
    setArrived(latest.id);
    setAccountId(latest.id);
  }
  const selected = accounts.find(({ id }) => id === accountId) ?? accounts[0];
  // The account on screen when it is lost, else the first one that is.
  const lost =
    selected !== undefined && selected.status !== "connected"
      ? selected
      : accounts.find(({ status }) => status !== "connected");
  const hasKey = !withoutKey(view.problem);
  // The catalog says whether Composio's own app covers it.
  const canConnect = connections !== null && !app.noSignIn && view.wholeCatalog && hasKey;
  // The codes of the person's own app are given on a computer; once there, they serve here too.
  const ownApp = useEnvironmentQuery(
    canConnect && app.needsOwnApp
      ? appEnvironment.ownApp({ environmentId, input: { app: app.slug } })
      : null,
  );
  const hasCodes = !app.needsOwnApp || ownApp.data?.ready === true;
  const newSignIn = connections?.signInOf();
  const lostSignIn = lost === undefined ? undefined : connections?.signInOf(lost.id);

  const button = (label: string, replaces?: string) => (
    <PageFoot>
      <View className="flex-1">
        <Button
          fullWidth
          tone="contrast"
          label={label}
          loading={connections?.isStarting(replaces) === true}
          onPress={() => connections?.signIn(replaces)}
        />
      </View>
    </PageFoot>
  );
  const foot =
    connections === null ? null : isUnderWay(newSignIn) ? (
      <SignInFoot connections={connections} signIn={newSignIn} />
    ) : isUnderWay(lostSignIn) ? (
      <SignInFoot connections={connections} signIn={lostSignIn} />
    ) : lost !== undefined && hasKey ? (
      button(gt`Reconnect ${{ name }}`, lost.id)
    ) : accounts.length === 0 && canConnect && hasCodes ? (
      button(gt`Connect ${{ name }}`)
    ) : null;

  const menuItems = [
    ...(canConnect && hasCodes && accounts.length > 0 && !isUnderWay(newSignIn)
      ? [{ id: "add", title: gt`Add an account`, onPress: () => connections.signIn() }]
      : []),
    ...(connections === null
      ? []
      : accounts.map((account) => ({
          id: account.id,
          title:
            accounts.length === 1
              ? gt`Disconnect…`
              : gt`Disconnect ${{ name: accountText(account.id, accounts) ?? name }}…`,
          destructive: true,
          onPress: () => {
            setLeaving(account);
            setIsLeaving(true);
          },
        }))),
  ];
  return (
    <>
      <AtelierFrame
        title={name}
        menus={
          menuItems.length === 0 ? [] : [{ title: gt`More`, icon: "ellipsis", items: menuItems }]
        }
        foot={foot}
      >
        <PageSubject
          mark={<AppLogo app={app} logos={view.logos} size={ND.emptyFace} />}
          name={name}
          description={app.description}
          state={stateText(app)}
        />
        {lost === undefined ? null : (
          <LostAccount
            account={lost}
            siblings={accounts}
            bots={bots}
            isSigningIn={isUnderWay(lostSignIn)}
          />
        )}
        {connections === null ? null : (
          <>
            <SignInNote app={app} connections={connections} />
            {lost === undefined ? null : (
              <SignInNote app={app} connections={connections} replaces={lost.id} />
            )}
          </>
        )}
        <AppsNotices environmentId={environmentId} view={view} />
        <FullAccessNote environmentId={environmentId} accounts={accounts} bots={bots} />
        {accounts.length > 0 || isUnderWay(newSignIn) ? null : app.noSignIn ? (
          <Note>{gt`Yunoo cannot connect ${{ name }} yet: it does not use a sign-in page.`}</Note>
        ) : app.needsOwnApp && ownApp.data?.ready !== true && !ownApp.isPending ? (
          <Note>
            {gt`Composio has no app of its own for ${{ name }}: it takes yours. Connect it a first time from a computer, where you give its codes.`}
          </Note>
        ) : connections === null ? (
          <Note>{gt`This phone may not connect apps on this computer.`}</Note>
        ) : null}
        {hasKey ? (
          <>
            <NdSectionTitle>{gt`What it allows`}</NdSectionTitle>
            <AppAbilities environmentId={environmentId} slug={app.slug} />
          </>
        ) : null}
        {selected === undefined ? null : (
          <>
            <AccountChoice accounts={accounts} selected={selected} onSelect={setAccountId} />
            <AppBots
              key={selected.id}
              environmentId={environmentId}
              app={app}
              account={selected}
              bots={bots}
              access={access}
            />
          </>
        )}
        <Facts app={app} account={selected} />
      </AtelierFrame>
      <DisconnectSheet
        environmentId={environmentId}
        app={app}
        open={isLeaving}
        account={leaving}
        siblings={accounts}
        bots={bots}
        onChanged={view.refreshAccounts}
        onClose={() => setIsLeaving(false)}
        onClosed={() => setLeaving(null)}
      />
    </>
  );
}

export type AtelierAppParams = {
  readonly environmentId: EnvironmentId;
  readonly slug: string;
};

function OpenedApp(props: AtelierAppParams) {
  const gt = useGT();
  const { environmentId, slug } = props;
  const shown = useAppsShown(environmentId);
  const view = useAtelierApps(shown ? environmentId : null);
  const app = [...view.own, ...view.others].find((each) => each.slug === slug);
  if (shown && app !== undefined && view.ownLoaded) {
    const body = { environmentId, app, view };
    return app.yunoo === null ? (
      <ComposioAppBody {...body} />
    ) : (
      <YunooAppBody {...body} yunoo={app.yunoo} />
    );
  }
  return (
    <AtelierFrame title={app?.name ?? gt`Atelier`}>
      {!shown ? (
        <Note>{gt`This computer does not show apps.`}</Note>
      ) : !view.ownLoaded || view.catalogLoading ? (
        <Note>{gt`Reading your apps…`}</Note>
      ) : (
        <>
          <Note>{gt`No app is named ${{ slug }} here.`}</Note>
          <AppsNotices environmentId={environmentId} view={view} />
        </>
      )}
    </AtelierFrame>
  );
}

/** One app: what it allows, the bots that have it, and connecting it. */
export function AppPage({ route }: StaticScreenProps<AtelierAppParams>) {
  const environmentId = EnvironmentId.make(route.params.environmentId);
  const { slug } = route.params;
  return (
    <RowFormSurface>
      <View className="flex-1 bg-nd-canvas">
        <OpenedApp key={`${environmentId} ${slug}`} environmentId={environmentId} slug={slug} />
      </View>
    </RowFormSurface>
  );
}
