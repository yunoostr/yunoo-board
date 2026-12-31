import { useNavigate } from "@tanstack/react-router";
import type { AppAccount, Bot, EnvironmentId } from "@yunoo/contracts";
import { appAccountName } from "@yunoo/shared/appAccountName";
import { T, useGT, useLocale, Var } from "gt-react";

import {
  AbilityList,
  AppAction,
  BotAbilities,
  LevelMenu,
  LostAccount,
  OutLink,
  useAppDetails,
  useYunooAbilities,
} from "../../atelier/apps/AppPage";
import { useAppAccountText } from "../../atelier/apps/appAccountText";
import { AppEntryPoints } from "../../atelier/apps/appEntryPoints";
import { AppHistorySection } from "../../atelier/apps/AppHistorySection";
import { AppLogo } from "../../atelier/apps/AppLogo";
import { AppMenu, isUnderWay, SignInNote } from "../../atelier/apps/AppSignInState";
import { AppRows, AppsNotice } from "../../atelier/apps/AtelierApps";
import { AppTroubleLine } from "../../atelier/apps/AppTrouble";
import type { AtelierApp } from "../../atelier/apps/atelierApps.logic";
import type { YunooApp } from "../../atelier/apps/knownApps";
import {
  type AtelierAppsView,
  useAppsShown,
  useAtelierApps,
  withoutKey,
} from "../../atelier/apps/useAtelierApps";
import { useAtelierPage } from "../../atelier/useAtelierPage";
import { connectionSettings } from "../../automations/serviceConnection";
import { AppProtectionNotice, useAppProtectionLoaded } from "../../protection/AppProtectionNotice";
import { Button } from "../../ui/button";
import { Switch } from "../../ui/switch";
import { RowTab, TabRow } from "../TabRow";
import { AtelierFrame, AtelierNote, BackToAtelier } from "./AtelierFrame";
import {
  BotSwitchRow,
  DetailColumns,
  DetailHeader,
  DetailSection,
  InfoRow,
  RowFrame,
} from "./DetailParts";
import { Shelf, ShelfTile } from "./Shelf";
import { SHELF_CATEGORIES } from "./shelfCategories";

const NEAR = 3;

type AppDetails = ReturnType<typeof useAppDetails>;

/** Every bot with its switch, for the account shown. Before one is connected, none can have it. */
function AppBots(props: {
  readonly environmentId: EnvironmentId;
  readonly app: AtelierApp;
  readonly details: AppDetails;
}) {
  const gt = useGT();
  const accountText = useAppAccountText();
  const { app, environmentId } = props;
  const { access, accounts, bots, selected, setAccountId } = props.details;
  const rights = selected === undefined ? [] : access.botsOf(selected);
  // A bot whose file cannot be read keeps its row: its right can still be taken away.
  const unreadable = rights.filter((right) => !bots.some((bot) => bot.id === right.id));
  const row = (account: AppAccount | undefined, id: Bot["id"], bot: Bot | undefined) => {
    const right = rights.find((each) => each.id === id);
    const name = bot?.name ?? id;
    const pending = account !== undefined && access.isPending(account.id, id);
    const waiting = right?.waiting === true;
    return (
      <BotSwitchRow
        key={id}
        environmentId={environmentId}
        bot={bot}
        name={name}
        busy={pending}
        note={waiting ? <T>Its file cannot be read: no access until it is repaired</T> : undefined}
      >
        {right === undefined || waiting || account === undefined ? null : (
          <LevelMenu
            name={name}
            access={right.access}
            pending={pending}
            onChange={(level) => access.change(account.id, id, level)}
          />
        )}
        <Switch
          aria-label={gt`Give ${{ app: app.name }} to ${{ name }}`}
          checked={right !== undefined}
          disabled={account === undefined || pending}
          onCheckedChange={(on) => {
            if (account !== undefined) access.change(account.id, id, on ? "read" : "none");
          }}
        />
      </BotSwitchRow>
    );
  };
  return (
    <DetailSection title={<T>Who can use it</T>}>
      {accounts.length < 2 || selected === undefined ? null : (
        <TabRow label={gt`Accounts`} value={selected.id} onValueChange={setAccountId}>
          {accounts.map((account) => {
            const name = appAccountName(account.id, accounts);
            return (
              <RowTab key={account.id} value={account.id}>
                {name === null ? account.id : accountText(name)}
              </RowTab>
            );
          })}
        </TabRow>
      )}
      {selected !== undefined && accounts.length > 1 && selected.status !== "connected" ? (
        <LostAccount app={app} account={selected} />
      ) : null}
      {bots.length + unreadable.length === 0 ? (
        <AtelierNote>
          <T>You have no bot yet.</T>
        </AtelierNote>
      ) : (
        <RowFrame>
          {bots.map((bot) => row(selected, bot.id, bot))}
          {unreadable.map((right) => row(selected, right.id, undefined))}
        </RowFrame>
      )}
      {access.error === null ? null : (
        <p role="alert" className="text-destructive-foreground">
          {access.error}
        </p>
      )}
    </DetailSection>
  );
}

/** Linear, GitHub and Jira: Yunoo connects them itself, for every bot alike. */
function YunooAppBots(props: {
  readonly environmentId: EnvironmentId;
  readonly app: AtelierApp;
  readonly yunoo: YunooApp;
}) {
  const navigate = useNavigate();
  const { app, environmentId, yunoo } = props;
  return (
    <DetailSection title={<T>Who can use it</T>}>
      {app.connection === null ? null : (
        <RowFrame>
          <InfoRow label={<T>All your bots</T>}>
            <T context="what a bot may do with an app">Read and write</T>
          </InfoRow>
        </RowFrame>
      )}
      <p className="text-nd-text-muted">
        <T>
          Yunoo connects <Var>{app.name}</Var> itself: all your bots have it, and Yunoo’s own pages
          use the same connection.
        </T>
      </p>
      {app.connection?.state === "connected" ? null : (
        <Button
          size="sm"
          className="self-start"
          onClick={() => void navigate(connectionSettings(environmentId, yunoo))}
        >
          {app.connection === null ? <T>Connect in the settings</T> : <T>Check the connection</T>}
        </Button>
      )}
    </DetailSection>
  );
}

function YunooAbilities({ yunoo }: { readonly yunoo: YunooApp }) {
  const abilities = useYunooAbilities(yunoo);
  return (
    <div className="flex flex-col gap-5">
      <AbilityList
        title={<T context="what a bot may do with an app">Read</T>}
        items={abilities.read}
      />
      <AbilityList
        title={<T context="what a bot may do with an app">Write</T>}
        items={abilities.write}
      />
    </div>
  );
}

function AppInfo(props: {
  readonly environmentId: EnvironmentId;
  readonly app: AtelierApp;
  readonly details: AppDetails;
}) {
  const gt = useGT();
  const locale = useLocale();
  const navigate = useNavigate();
  const { app, environmentId } = props;
  const { connectedAt, labels, selectedText } = props.details;
  const { name, yunoo } = app;
  return (
    <DetailSection title={<T>Info</T>}>
      <RowFrame>
        {labels.length === 0 ? null : (
          <InfoRow label={<T>Category</T>}>{labels.join(", ")}</InfoRow>
        )}
        {yunoo === null ? (
          <InfoRow label={<T>Asks before writing</T>}>
            <T>Yes, except a bot in full access</T>
          </InfoRow>
        ) : null}
        <InfoRow label={<T>Connection</T>}>
          {yunoo !== null ? (
            <T>In Yunoo</T>
          ) : app.needsOwnApp ? (
            <T>Through Composio, with your own app</T>
          ) : (
            <T>Through Composio</T>
          )}
        </InfoRow>
        <InfoRow label={<T>Where the data goes</T>}>
          {yunoo === null ? (
            <T>
              Through Composio’s servers, then to <Var>{name}</Var>.
            </T>
          ) : (
            <T>
              Straight to <Var>{name}</Var>.
            </T>
          )}
        </InfoRow>
        {selectedText === null ? null : <InfoRow label={<T>Account</T>}>{selectedText}</InfoRow>}
        {connectedAt === null || Number.isNaN(connectedAt.getTime()) ? null : (
          <InfoRow label={<T>Connected on</T>}>
            {connectedAt.toLocaleDateString(locale, { dateStyle: "long" })}
          </InfoRow>
        )}
      </RowFrame>
      <div className="flex flex-col items-start gap-1.5 pt-1 text-xs text-nd-text-muted">
        {app.site === null ? null : <OutLink href={app.site}>{gt`${{ name }} website`}</OutLink>}
        {yunoo === null ? (
          <OutLink href={`https://composio.dev/toolkits/${encodeURIComponent(app.slug)}`}>
            {gt`${{ name }} on Composio`}
          </OutLink>
        ) : (
          <button
            type="button"
            className="cursor-pointer rounded-sm underline decoration-border underline-offset-4 outline-none hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            onClick={() => void navigate(connectionSettings(environmentId, yunoo))}
          >
            {gt`${{ name }} settings`}
          </button>
        )}
      </div>
    </DetailSection>
  );
}

/** What is under way or missing for an app to be connected. */
function ConnectNotes({
  app,
  details,
}: {
  readonly app: AtelierApp;
  readonly details: AppDetails;
}) {
  const { accounts, signIn } = details;
  if (app.yunoo !== null) return null;
  const waiting = isUnderWay(signIn);
  return (
    <div className="flex max-w-[75ch] flex-col gap-2 text-nd-text-muted empty:hidden">
      <SignInNote app={app} />
      {accounts[0] === undefined || accounts.length > 1 ? null : (
        <SignInNote app={app} replaces={accounts[0].id} />
      )}
      {accounts.length > 0 || waiting ? null : app.needsOwnApp ? (
        <p>
          <T>
            Composio has no app of its own for <Var>{app.name}</Var>: it takes yours. You create it
            on <Var>{app.name}</Var>’s site, paste its codes here, then connect your account. Allow
            about ten minutes.
          </T>
        </p>
      ) : app.noSignIn ? (
        <p>
          <T>
            Yunoo cannot connect <Var>{app.name}</Var> yet: it does not use a sign-in page.
          </T>
        </p>
      ) : null}
    </div>
  );
}

function AppBody(props: {
  readonly environmentId: EnvironmentId;
  readonly app: AtelierApp;
  readonly view: AtelierAppsView;
}) {
  const { app, environmentId, view } = props;
  const { yunoo } = app;
  const details = useAppDetails(environmentId, app, view);
  const { access, accounts, bots, hasActionsRead, near, selected } = details;
  return (
    <>
      <DetailHeader
        tile={
          <ShelfTile large>
            <AppLogo app={app} logos={view.logos} />
          </ShelfTile>
        }
        name={app.name}
        description={app.description}
        action={
          <>
            <AppAction
              environmentId={environmentId}
              app={app}
              view={view}
              bots={bots}
              accounts={accounts}
              selected={selected}
              access={access}
            />
            {yunoo === null ? (
              <AppMenu environmentId={environmentId} app={app} accounts={accounts} />
            ) : null}
          </>
        }
      >
        <AppTroubleLine app={app} accounts={accounts} selected={selected} bots={bots} />
      </DetailHeader>
      <ConnectNotes app={app} details={details} />
      <AppProtectionNotice environmentId={environmentId} accounts={accounts} bots={bots} />
      {yunoo === null ? <AppsNotice view={view} /> : null}
      <DetailColumns
        main={
          <>
            {yunoo === null ? (
              <AppBots environmentId={environmentId} app={app} details={details} />
            ) : (
              <YunooAppBots environmentId={environmentId} app={app} yunoo={yunoo} />
            )}
            {yunoo === null ? (
              <AppHistorySection environmentId={environmentId} app={app} bots={bots} />
            ) : null}
          </>
        }
        aside={
          <>
            {yunoo !== null || !withoutKey(view.problem) ? (
              <DetailSection title={<T>What it allows</T>}>
                {yunoo === null ? (
                  <BotAbilities environmentId={environmentId} slug={app.slug} />
                ) : (
                  <YunooAbilities yunoo={yunoo} />
                )}
              </DetailSection>
            ) : null}
            {/* Under the list of actions: it shows once that one has its height. */}
            {hasActionsRead ? (
              <AppInfo environmentId={environmentId} app={app} details={details} />
            ) : null}
          </>
        }
      />
      {near.length === 0 || !hasActionsRead ? null : (
        <Shelf title={<T>In the same category</T>}>
          <AppRows
            environmentId={environmentId}
            bots={new Map(bots.map((bot) => [bot.id, bot]))}
            logos={view.logos}
            apps={near.slice(0, NEAR)}
          />
        </Shelf>
      )}
    </>
  );
}

/** One app in the Atelier. */
export function NewAppPage(props: { readonly slug: string; readonly env: string | undefined }) {
  const navigate = useNavigate();
  const page = useAtelierPage({ env: props.env }, false);
  const { environmentId } = page;
  const shown = useAppsShown(environmentId);
  const view = useAtelierApps(shown ? environmentId : null);
  const protectionLoaded = useAppProtectionLoaded(environmentId);
  const app = [...view.own, ...view.others].find((each) => each.slug === props.slug);
  return (
    <AppEntryPoints
      environmentId={shown ? environmentId : null}
      accounts={view.accounts}
      refreshAccounts={view.refreshAccounts}
    >
      <AtelierFrame
        page={page}
        category={SHELF_CATEGORIES.find((id) => id === app?.categories[0])}
        onEnvironment={(env) =>
          void navigate({
            to: "/atelier/apps/$slug",
            params: { slug: props.slug },
            search: { env },
            replace: true,
          })
        }
      >
        <BackToAtelier search={environmentId === null ? {} : { env: environmentId }} />
        {environmentId === null ? (
          <AtelierNote>
            <T>No computer is connected.</T>
          </AtelierNote>
        ) : !page.answered ? null : !shown ? (
          <AtelierNote>
            <T>This computer does not show apps.</T>
          </AtelierNote>
        ) : app !== undefined && view.ownLoaded && protectionLoaded ? (
          <AppBody
            key={`${environmentId} ${app.slug}`}
            environmentId={environmentId}
            app={app}
            view={view}
          />
        ) : !view.ownLoaded || !protectionLoaded || view.catalogLoading ? (
          <AtelierNote>
            <T>Reading your apps…</T>
          </AtelierNote>
        ) : (
          <>
            <AtelierNote>
              <T>
                No app is named <Var>{props.slug}</Var> here.
              </T>
            </AtelierNote>
            <AppsNotice view={view} />
          </>
        )}
      </AtelierFrame>
    </AppEntryPoints>
  );
}
