import { Tabs } from "@base-ui/react/tabs";
import { useNavigate } from "@tanstack/react-router";
import type { AppAccess, AppAccount, AppAccountBot, Bot, EnvironmentId } from "@yunoo/contracts";
import { appAccountName, appAccountOrder } from "@yunoo/shared/appAccountName";
import { part, plural, T, useGT, useLocale, Var } from "gt-react";
import { ArrowUpRightIcon, CheckIcon, ChevronDownIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { cn } from "~/lib/utils";
import { appEnvironment } from "~/state/apps";
import { useBotLayouts, useBotsOf } from "~/state/bots";
import { useEnvironmentQuery } from "~/state/query";
import { connectionSettings } from "../../automations/serviceConnection";
import { StillBotAvatar } from "../../bots/BotAvatar";
import { BotPicker } from "../../catalog/BotPicker";
import { CatalogPage, CatalogSection } from "../../catalog/Catalog";
import { AppProtectionNotice, useAppProtectionLoaded } from "../../protection/AppProtectionNotice";
import { Button } from "../../ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "../../ui/menu";
import { AtelierEnvironmentPicker, useAtelierEnvironment } from "../AtelierEnvironment";
import { AtelierBreadcrumb } from "../AtelierPage";
import {
  type ReadAbility,
  readAbilities,
  type WriteAbility,
  writeAbilities,
} from "./appActions.logic";
import { useAppAccountText } from "./appAccountText";
import { useAppCategoryLabels } from "./appCategories";
import { AppEntryPoints, useAppEntryPoints } from "./appEntryPoints";
import { AppHistorySection } from "./AppHistorySection";
import { AppLogo } from "./AppLogo";
import {
  AppMenu,
  ConnectButton,
  isUnderWay,
  SignInNote,
  SignInWait,
  useCanConnect,
  useSignInOf,
} from "./AppSignInState";
import { AppRows, AppsNotice } from "./AtelierApps";
import { AppTroubleLine, lostAccount, ReconnectApp } from "./AppTrouble";
import { type AtelierApp, relatedApps } from "./atelierApps.logic";
import type { YunooApp } from "./knownApps";
import { useAppAccess } from "./useAppAccess";
import { type AtelierAppsView, useAppsShown, useAtelierApps, withoutKey } from "./useAtelierApps";

const NEAR = 4;
const EMPTY_LAYOUT = { ungrouped: [], groups: [] };
const TAB_CLASS =
  "-mb-px max-w-64 shrink-0 cursor-pointer truncate border-b-2 border-transparent pb-2 text-sm font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground data-[active]:border-foreground data-[active]:text-foreground";

function Fact(props: { readonly label: ReactNode; readonly children: ReactNode }) {
  return (
    <div>
      <div className="text-xs text-muted-foreground">{props.label}</div>
      <div className="mt-1 text-sm leading-relaxed">{props.children}</div>
    </div>
  );
}

export function OutLink(props: { readonly href: string; readonly children: ReactNode }) {
  return (
    <a
      href={props.href}
      target="_blank"
      rel="noreferrer"
      className="flex w-fit items-center gap-1.5 underline decoration-border underline-offset-4 hover:decoration-foreground"
    >
      {props.children}
      <ArrowUpRightIcon aria-hidden className="size-3.5 text-muted-foreground" />
    </a>
  );
}

function AppState(props: { readonly app: AtelierApp }) {
  const { connection } = props.app;
  return (
    // As tall as the button that takes its place once the catalog is read.
    <span className="flex min-h-9 shrink-0 items-center gap-2 text-sm text-muted-foreground sm:min-h-8">
      <span
        aria-hidden
        className={cn(
          "size-1.5 rounded-full",
          connection === null
            ? "bg-muted-foreground/50"
            : connection.state === "connected" && connection.paused === undefined
              ? "bg-success"
              : "bg-warning",
        )}
      />
      {connection === null ? (
        <T context="an app">Not connected</T>
      ) : connection.state === "connected" && connection.paused !== undefined ? (
        <T context="an app">Paused</T>
      ) : connection.state === "connected" ? (
        <T context="an app">Connected</T>
      ) : connection.state === "expired" ? (
        <T>Connection expired</T>
      ) : connection.state === "stopped" ? (
        <T>Connection stopped</T>
      ) : (
        <T>Connection to check</T>
      )}
    </span>
  );
}

/** What a bot may do on an account, and the menu that changes it. */
export function LevelMenu(props: {
  readonly name: string;
  readonly access: AppAccess;
  /** Its bot cannot be read: the right can only be taken away. */
  readonly onlyRemove: boolean;
  readonly pending: boolean;
  readonly onChange: (access: AppAccess | "none") => void;
}) {
  const gt = useGT();
  const { access, name } = props;
  const level =
    access === "read"
      ? gt({ context: "what a bot may do with an app" })`Read`
      : gt({ context: "what a bot may do with an app" })`Read and write`;
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            size="sm"
            variant="ghost"
            disabled={props.pending}
            aria-label={gt`Access of ${{ name }}: ${{ level }}`}
          />
        }
      >
        {level}
        <ChevronDownIcon aria-hidden />
      </MenuTrigger>
      <MenuPopup align="end" className="w-72">
        {props.onlyRemove ? null : (
          <>
            <MenuRadioGroup
              value={access}
              onValueChange={(value) => {
                if (value !== access && (value === "read" || value === "write"))
                  props.onChange(value);
              }}
            >
              <MenuRadioItem value="read" closeOnClick>
                <T context="what a bot may do with an app">Read</T>
                <span className="block text-xs text-muted-foreground">
                  <T>Search and read, without changing anything</T>
                </span>
              </MenuRadioItem>
              <MenuRadioItem value="write" closeOnClick>
                <T context="what a bot may do with an app">Read and write</T>
                <span className="block text-xs text-muted-foreground">
                  <T>And also create, change, send and delete</T>
                </span>
              </MenuRadioItem>
            </MenuRadioGroup>
            <MenuSeparator />
          </>
        )}
        <MenuItem variant="destructive" onClick={() => props.onChange("none")}>
          <T context="take an app away from a bot">Remove</T>
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

function BotRow(props: {
  readonly environmentId: EnvironmentId;
  readonly right: AppAccountBot;
  readonly bot: Bot | undefined;
  readonly pending: boolean;
  readonly onChange: (access: AppAccess | "none") => void;
}) {
  const { bot, right, pending } = props;
  const waiting = right.waiting === true;
  const name = bot?.name ?? right.id;
  return (
    <li
      aria-busy={pending}
      className={cn("flex items-center gap-3 border-b py-2.5", pending && "opacity-60")}
    >
      {bot === undefined ? (
        <span aria-hidden className="size-[30px] shrink-0 rounded-full border border-dashed" />
      ) : (
        <StillBotAvatar environmentId={props.environmentId} bot={bot} size={30} />
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{name}</span>
        <span className="block truncate text-xs text-muted-foreground">
          {waiting ? (
            <T>Its file cannot be read: no access until it is repaired</T>
          ) : (
            (bot?.role ?? null)
          )}
        </span>
      </span>
      <LevelMenu
        name={name}
        access={right.access}
        onlyRemove={waiting}
        pending={pending}
        onChange={props.onChange}
      />
    </li>
  );
}

/** Why no bot can use the account, and its way back. */
export function LostAccount(props: { readonly app: AtelierApp; readonly account: AppAccount }) {
  const { connections } = useAppEntryPoints();
  const { account, app } = props;
  const signIn = useSignInOf(app.slug, account.id);
  return (
    <div className="flex flex-col gap-2 border-b py-3 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <span className="min-w-0 flex-1 basis-60 text-warning-foreground">
          {isUnderWay(signIn) ? (
            <T>Sign in with the same account: your bots keep their access.</T>
          ) : account.status === "expired" ? (
            <T>This account asks for a new sign-in: until then, no bot can use it.</T>
          ) : (
            <T>This account was disconnected: no bot can use it.</T>
          )}
        </span>
        {isUnderWay(signIn) ? (
          <SignInWait signIn={signIn} />
        ) : connections === null ? null : (
          <Button
            size="sm"
            variant="outline"
            disabled={connections.isStarting(app.slug, account.id)}
            onClick={() => connections.signIn(app, account.id)}
          >
            <T context="an app">Reconnect</T>
          </Button>
        )}
      </div>
      <SignInNote app={app} replaces={account.id} />
    </div>
  );
}

function GiveToBot(props: {
  readonly label: string;
  readonly primary?: boolean;
  readonly environmentId: EnvironmentId;
  readonly account: AppAccount;
  readonly bots: ReadonlyArray<Bot>;
  readonly access: ReturnType<typeof useAppAccess>;
}) {
  const { access, account, bots, environmentId } = props;
  const layout =
    useBotLayouts().find((entry) => entry.environmentId === environmentId)?.layout ?? EMPTY_LAYOUT;
  if (bots.length === 0) return null;
  const rights = access.botsOf(account);
  return (
    <BotPicker
      primary={props.primary === true}
      label={props.label}
      environmentId={environmentId}
      bots={bots}
      layout={layout}
      has={bots
        .map((bot) => bot.id)
        .filter(
          (id) => rights.some((right) => right.id === id) || access.isPending(account.id, id),
        )}
      onPick={(bot) => access.change(account.id, bot.id, "read")}
    />
  );
}

function AccountBots(props: {
  readonly environmentId: EnvironmentId;
  readonly app: AtelierApp;
  readonly account: AppAccount;
  readonly bots: ReadonlyArray<Bot>;
  readonly access: ReturnType<typeof useAppAccess>;
  /** The page's header already says it of the only account. */
  readonly saysLost: boolean;
}) {
  const gt = useGT();
  const { access, account, app, bots, environmentId } = props;
  const rights = access.botsOf(account);
  const byId = new Map(bots.map((bot) => [bot.id, bot]));
  // In the owner's order; a bot that cannot be read has no place in it, and comes last.
  const order = new Map(bots.map((bot, index) => [bot.id, index]));
  const sorted = [...rights].sort(
    (a, b) => (order.get(a.id) ?? bots.length) - (order.get(b.id) ?? bots.length),
  );
  const change = (bot: AppAccountBot["id"], level: AppAccess | "none") =>
    access.change(account.id, bot, level);
  return (
    <>
      {props.saysLost && account.status !== "connected" ? (
        <LostAccount app={app} account={account} />
      ) : null}
      {sorted.length === 0 ? (
        <p className="py-3 text-sm text-muted-foreground">
          <T>
            No bot has <Var>{app.name}</Var> yet.
          </T>
        </p>
      ) : (
        <ul>
          {sorted.map((right) => (
            <BotRow
              key={right.id}
              environmentId={environmentId}
              right={right}
              bot={byId.get(right.id)}
              pending={access.isPending(account.id, right.id)}
              onChange={(level) => change(right.id, level)}
            />
          ))}
        </ul>
      )}
      <GiveToBot
        label={sorted.length === 0 ? gt`Give to a bot` : gt`Give to another bot`}
        environmentId={environmentId}
        account={account}
        bots={bots}
        access={access}
      />
      {access.error === null ? null : (
        <p role="alert" className="pt-2 text-sm text-destructive-foreground">
          {access.error}
        </p>
      )}
    </>
  );
}

function MyBots(props: {
  readonly environmentId: EnvironmentId;
  readonly app: AtelierApp;
  readonly accounts: ReadonlyArray<AppAccount>;
  readonly selected: AppAccount;
  readonly onSelect: (accountId: string) => void;
  readonly bots: ReadonlyArray<Bot>;
  readonly access: ReturnType<typeof useAppAccess>;
}) {
  const gt = useGT();
  const accountText = useAppAccountText();
  const { accounts, selected } = props;
  const list = (account: AppAccount) => (
    <AccountBots
      environmentId={props.environmentId}
      app={props.app}
      account={account}
      bots={props.bots}
      access={props.access}
      saysLost={accounts.length > 1}
    />
  );
  if (accounts.length < 2) {
    return (
      <section>
        <h2 className="mb-2 text-base font-semibold">
          <T>My bots</T>
        </h2>
        {list(selected)}
      </section>
    );
  }
  return (
    <section>
      <h2 className="mb-3 text-base font-semibold">
        <T>My bots, account by account</T>
      </h2>
      <Tabs.Root
        value={selected.id}
        onValueChange={(value) => {
          if (typeof value === "string") props.onSelect(value);
        }}
      >
        <Tabs.List
          aria-label={gt`Accounts`}
          className="flex gap-6 overflow-x-auto border-b [scrollbar-width:none]"
        >
          {accounts.map((account) => {
            const name = appAccountName(account.id, accounts);
            return (
              <Tabs.Tab key={account.id} value={account.id} className={TAB_CLASS}>
                {name === null ? null : accountText(name)}
              </Tabs.Tab>
            );
          })}
        </Tabs.List>
        <Tabs.Panel value={selected.id} className="outline-none">
          {list(selected)}
        </Tabs.Panel>
      </Tabs.Root>
    </section>
  );
}

export function AbilityList(props: {
  readonly title: ReactNode;
  readonly items: ReadonlyArray<string>;
  readonly others?: number;
}) {
  const gt = useGT();
  const others = props.others ?? 0;
  return (
    <div>
      <h3 className="mb-3 text-sm text-muted-foreground">{props.title}</h3>
      {props.items.length + others === 0 ? (
        <p className="text-sm text-muted-foreground">
          <T context="actions of an app">Nothing</T>
        </p>
      ) : (
        <ul className="flex flex-col gap-2.5 text-sm">
          {props.items.map((item) => (
            <li key={item} className="flex items-start gap-3">
              <CheckIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 break-words">{item}</span>
            </li>
          ))}
          {others === 0 ? null : (
            <li className="ps-7 text-muted-foreground">
              {props.items.length === 0
                ? gt`${plural(
                    { count: others },
                    {
                      one: part`${{ count: others }} action`,
                      other: part`${{ count: others }} actions`,
                    },
                  )}`
                : gt`${plural(
                    { count: others },
                    {
                      one: part`and ${{ count: others }} other action`,
                      other: part`and ${{ count: others }} other actions`,
                    },
                  )}`}
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

function useAbilityLabels(): {
  readonly read: Record<ReadAbility, string>;
  readonly write: Record<WriteAbility, string>;
} {
  const gt = useGT();
  return {
    read: {
      attachments: gt`Open attachments`,
      drafts: gt`Read drafts`,
      labels: gt`See labels`,
      comments: gt`Read comments`,
      events: gt`See events and meetings`,
      channels: gt`See channels`,
      messages: gt`Search and read messages`,
      contacts: gt`Look up contacts`,
      customers: gt`Look up companies and customers`,
      tasks: gt`Read tasks and tickets`,
      projects: gt`See projects and boards`,
      payments: gt`See payments and orders`,
      code: gt`Read code and pull requests`,
      files: gt`Search and read files`,
      pages: gt`Search and read pages and documents`,
      tables: gt`Read tables and records`,
      members: gt`See members and teams`,
      reports: gt`See reports and figures`,
    },
    write: {
      draft: gt`Prepare drafts`,
      send: gt`Reply, send and publish`,
      create: gt`Create and add`,
      change: gt`Change what is there`,
      organize: gt`Sort, move and archive`,
      share: gt`Share and invite`,
      delete: gt`Delete`,
    },
  };
}

/** What each level allows, from the server's own rule; only the words are chosen here. */
export function BotAbilities(props: {
  readonly environmentId: EnvironmentId;
  readonly slug: string;
}) {
  const gt = useGT();
  const labels = useAbilityLabels();
  const [all, setAll] = useState(false);
  const { environmentId, slug } = props;
  const actions = useEnvironmentQuery(
    appEnvironment.actions({ environmentId, input: { app: slug } }),
  );
  const { data } = actions;
  if (data === null && actions.error === null) {
    return (
      <p className="text-sm text-muted-foreground">
        <T>Reading what this app can do…</T>
      </p>
    );
  }
  if (data === null || data.problem !== undefined) {
    return (
      <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
        <T>What this app can do could not be read.</T>
        <Button size="sm" variant="outline" onClick={actions.refresh}>
          <T>Try again</T>
        </Button>
      </div>
    );
  }
  const read = readAbilities(data.read, slug);
  const write = writeAbilities(data.write, slug);
  const count = data.read.length + data.write.length;
  return (
    <>
      <div className="grid grid-cols-1 gap-x-10 gap-y-8 @2xl:grid-cols-2">
        <AbilityList
          title={<T>With Read</T>}
          {...(all
            ? { items: data.read.map((action) => action.title) }
            : { items: read.shown.map((id) => labels.read[id]), others: read.others })}
        />
        <AbilityList
          title={<T>With Read and write, in addition</T>}
          {...(all
            ? { items: data.write.map((action) => action.title) }
            : { items: write.shown.map((id) => labels.write[id]), others: write.others })}
        />
      </div>
      {count === 0 ? null : (
        <Button
          size="sm"
          variant="ghost-muted"
          className="mt-4 -ms-2 w-fit"
          aria-expanded={all}
          onClick={() => setAll(!all)}
        >
          {all
            ? gt`Show less`
            : gt`${plural(
                { count },
                {
                  one: part`See the ${{ count }} action, by its name`,
                  other: part`See the ${{ count }} actions, one by one`,
                },
              )}`}
        </Button>
      )}
    </>
  );
}

/** Linear, GitHub and Jira: Yunoo connects them itself, for every bot alike. */
export function useYunooAbilities(app: YunooApp) {
  const gt = useGT();
  return app === "github"
    ? {
        read: [gt`Read pull requests and their checks`, gt`List and read issues`],
        write: [
          gt`Open, change and comment on pull requests`,
          gt`Review and merge pull requests`,
          gt`Create issues and comment on them`,
        ],
      }
    : {
        read: [gt`List and read tickets`, gt`Read comments`],
        write: [gt`Create a ticket`, gt`Comment on a ticket`, gt`Move a ticket to another state`],
      };
}

function YunooAppSections(props: {
  readonly environmentId: EnvironmentId;
  readonly app: AtelierApp;
  readonly yunoo: YunooApp;
}) {
  const navigate = useNavigate();
  const { app, environmentId, yunoo } = props;
  const abilities = useYunooAbilities(yunoo);
  return (
    <>
      <section>
        <h2 className="mb-2 text-base font-semibold">
          <T>My bots</T>
        </h2>
        {app.connection === null ? null : (
          <div className="flex items-center gap-3 border-b py-3 text-sm">
            <span className="min-w-0 flex-1 font-medium">
              <T>All your bots</T>
            </span>
            <span className="text-muted-foreground">
              <T context="what a bot may do with an app">Read and write</T>
            </span>
          </div>
        )}
        {app.connection?.state === "connected" ? null : (
          <Button
            className="mt-3"
            onClick={() => void navigate(connectionSettings(environmentId, yunoo))}
          >
            {app.connection === null ? <T>Connect in the settings</T> : <T>Check the connection</T>}
          </Button>
        )}
      </section>
      <section>
        <h2 className="mb-4 text-base font-semibold">
          <T>What your bots can do</T>
        </h2>
        <div className="grid grid-cols-1 gap-x-10 gap-y-8 @2xl:grid-cols-2">
          <AbilityList
            title={<T context="what a bot may do with an app">Read</T>}
            items={abilities.read}
          />
          <AbilityList
            title={<T context="what a bot may do with an app">Write</T>}
            items={abilities.write}
          />
        </div>
      </section>
    </>
  );
}

function ComposioAppSections(props: {
  readonly environmentId: EnvironmentId;
  readonly app: AtelierApp;
  readonly view: AtelierAppsView;
  readonly bots: ReadonlyArray<Bot>;
  readonly accounts: ReadonlyArray<AppAccount>;
  readonly selected: AppAccount | undefined;
  readonly onSelect: (accountId: string) => void;
  readonly access: ReturnType<typeof useAppAccess>;
}) {
  const { access, app, environmentId, selected, view } = props;
  const signIn = useSignInOf(app.slug);
  return (
    <>
      <AppsNotice view={view} />
      {selected === undefined ? null : (
        <MyBots
          environmentId={environmentId}
          app={app}
          accounts={props.accounts}
          selected={selected}
          onSelect={props.onSelect}
          bots={props.bots}
          access={access}
        />
      )}
      {app.needsOwnApp && selected === undefined && !isUnderWay(signIn) ? (
        <section>
          <h2 className="mb-2 text-base font-semibold">
            <T>Before you connect</T>
          </h2>
          <p className="max-w-[62ch] text-base leading-relaxed text-muted-foreground">
            <T>
              Composio has no app of its own for <Var>{app.name}</Var>: it takes yours. You create
              it on <Var>{app.name}</Var>’s site, paste its codes here, then connect your account.
              Allow about ten minutes.
            </T>
          </p>
        </section>
      ) : null}
      {withoutKey(view.problem) ? null : (
        <section>
          <h2 className="mb-4 text-base font-semibold">
            {selected === undefined ? (
              <T>What your bots will be able to do</T>
            ) : (
              <T>What your bots can do</T>
            )}
          </h2>
          <BotAbilities environmentId={environmentId} slug={app.slug} />
        </section>
      )}
      <AppHistorySection environmentId={environmentId} app={app} bots={props.bots} />
    </>
  );
}

/** What there is to do first with the app: connect it, finish signing in, or give it to a bot. */
export function AppAction(props: {
  readonly environmentId: EnvironmentId;
  readonly app: AtelierApp;
  readonly view: AtelierAppsView;
  readonly bots: ReadonlyArray<Bot>;
  readonly accounts: ReadonlyArray<AppAccount>;
  readonly selected: AppAccount | undefined;
  readonly access: ReturnType<typeof useAppAccess>;
  /** Off where the page shows the app's menu itself, whatever the action. */
  readonly withMenu?: boolean;
}) {
  const gt = useGT();
  const { access, app, environmentId, selected, view } = props;
  const signIn = useSignInOf(app.slug);
  const { connections } = useAppEntryPoints();
  const lost = lostAccount(props.accounts, selected);
  // The catalog says whether Composio's own app covers it.
  const canConnect = useCanConnect(app) && view.wholeCatalog && !withoutKey(view.problem);
  if (isUnderWay(signIn)) return <SignInWait signIn={signIn} />;
  if (lost !== undefined && connections !== null && !withoutKey(view.problem)) {
    return <ReconnectApp app={app} accountId={lost.id} />;
  }
  if (selected === undefined) {
    return app.connection === null && canConnect ? (
      <ConnectButton app={app} />
    ) : (
      <AppState app={app} />
    );
  }
  if (
    selected.status === "connected" &&
    props.bots.length > 0 &&
    access.botsOf(selected).length === 0
  ) {
    return (
      <GiveToBot
        primary
        label={gt`Give to a bot`}
        environmentId={environmentId}
        account={selected}
        bots={props.bots}
        access={access}
      />
    );
  }
  if (props.withMenu === false) return <AppState app={app} />;
  return (
    <div className="flex items-center gap-2">
      <AppState app={app} />
      <AppMenu environmentId={environmentId} app={app} accounts={props.accounts} />
    </div>
  );
}

/** One app as its page shows it: its accounts and the one chosen, its bots, its categories. */
export function useAppDetails(
  environmentId: EnvironmentId,
  app: AtelierApp,
  view: AtelierAppsView,
) {
  const categoryLabels = useAppCategoryLabels();
  const accountText = useAppAccountText();
  const { bots } = useBotsOf(environmentId);
  const [accountId, setAccountId] = useState<string | null>(null);
  const { yunoo } = app;
  const access = useAppAccess(environmentId, view);
  const { connections } = useAppEntryPoints();
  const signIn = useSignInOf(app.slug);
  const accounts = view.accounts
    .filter((account) => account.app === app.slug)
    .toSorted(appAccountOrder);
  // The account just connected is the one to show, once.
  const [arrived, setArrived] = useState<string | null>(null);
  const latest = connections?.signIns.findLast(
    (each) => each.state === "connected" && accounts.some((account) => account.id === each.id),
  );
  if (latest !== undefined && latest.id !== arrived) {
    setArrived(latest.id);
    setAccountId(latest.id);
  }
  const selected = accounts.find((account) => account.id === accountId) ?? accounts[0];
  const actions = useEnvironmentQuery(
    yunoo !== null || withoutKey(view.problem)
      ? null
      : appEnvironment.actions({ environmentId, input: { app: app.slug } }),
  );
  // What is under the list of actions shows once its height is known, and does not move after.
  const hasActionsRead = !actions.isPending || actions.data !== null || actions.error !== null;
  const selectedName = selected === undefined ? null : appAccountName(selected.id, accounts);
  const selectedText = selectedName === null ? null : accountText(selectedName);
  const near = relatedApps([...view.own, ...view.others], app).slice(0, NEAR);
  const labels = app.categories.flatMap((id) => {
    const label = Object.entries(categoryLabels).find(([each]) => each === id)?.[1];
    return label === undefined ? [] : [label];
  });
  const connectedAt = selected === undefined ? null : new Date(selected.connectedAt);
  return {
    access,
    accounts,
    bots,
    connectedAt,
    hasActionsRead,
    labels,
    near,
    selected,
    selectedText,
    setAccountId,
    signIn,
  };
}

function AppBody(props: {
  readonly environmentId: EnvironmentId;
  readonly app: AtelierApp;
  readonly view: AtelierAppsView;
}) {
  const gt = useGT();
  const locale = useLocale();
  const navigate = useNavigate();
  const { app, environmentId, view } = props;
  const { name, yunoo } = app;
  const {
    access,
    accounts,
    bots,
    connectedAt,
    hasActionsRead,
    labels,
    near,
    selected,
    selectedText,
    setAccountId,
    signIn,
  } = useAppDetails(environmentId, app, view);
  return (
    <div className="flex flex-col">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-4 border-b pb-8">
        <span className="flex size-18 shrink-0 items-center justify-center rounded-2xl border bg-card">
          <AppLogo app={app} logos={view.logos} />
        </span>
        <div className="min-w-0 flex-1 basis-48">
          <h1 className="text-3xl leading-tight font-semibold tracking-tight break-words">
            {name}
          </h1>
          {app.description === "" ? null : (
            <p className="mt-1 text-base text-muted-foreground">{app.description}</p>
          )}
          <AppTroubleLine {...{ app, accounts, selected, bots }} />
        </div>
        <AppAction {...{ environmentId, app, view, bots, accounts, selected, access }} />
        {yunoo === null ? (
          <div className="basis-full empty:hidden">
            <SignInNote app={app} />
            {accounts[0] === undefined || accounts.length > 1 ? null : (
              <SignInNote app={app} replaces={accounts[0].id} />
            )}
            {accounts.length > 0 || isUnderWay(signIn) ? null : app.needsOwnApp ? (
              <p className="text-sm text-muted-foreground">
                <T>
                  Takes your own <Var>{name}</Var> app, about ten minutes
                </T>
              </p>
            ) : app.noSignIn ? (
              <p className="text-sm text-muted-foreground">
                <T>
                  Yunoo cannot connect <Var>{name}</Var> yet: it does not use a sign-in page.
                </T>
              </p>
            ) : null}
          </div>
        ) : null}
        <AppProtectionNotice {...{ environmentId, accounts, bots }} />
      </div>
      <div className="grid grid-cols-1 gap-10 pt-8 @4xl:grid-cols-[minmax(0,1fr)_220px] @4xl:gap-16">
        <div className="flex min-w-0 flex-col gap-11">
          <p className="max-w-[62ch] text-base leading-relaxed">
            {yunoo === null ? (
              <T>
                With Read, your bots search and read, and change nothing. With Read and write, they
                also create, change, send and delete. A bot that is not in full access still asks
                you before each write.
              </T>
            ) : (
              <T>
                Yunoo connects <Var>{name}</Var> itself: all your bots have it, and Yunoo’s own
                pages use the same connection.
              </T>
            )}
          </p>
          {yunoo === null ? (
            <ComposioAppSections
              environmentId={environmentId}
              app={app}
              view={view}
              bots={bots}
              accounts={accounts}
              selected={selected}
              onSelect={setAccountId}
              access={access}
            />
          ) : (
            <YunooAppSections environmentId={environmentId} app={app} yunoo={yunoo} />
          )}
        </div>
        <aside
          className={cn(
            "grid grid-cols-2 gap-6 border-t pt-8 @4xl:flex @4xl:flex-col @4xl:border-t-0 @4xl:pt-1",
            hasActionsRead ? null : "@max-4xl:invisible",
          )}
        >
          <Fact label={<T>Connection</T>}>
            {yunoo !== null ? (
              <T>In Yunoo</T>
            ) : app.needsOwnApp ? (
              <T>Through Composio, with your own app</T>
            ) : (
              <T>Through Composio</T>
            )}
          </Fact>
          <Fact label={<T>Where the data goes</T>}>
            {yunoo === null ? (
              <T>
                Through Composio’s servers, then to <Var>{name}</Var>.
              </T>
            ) : (
              <T>
                Straight to <Var>{name}</Var>.
              </T>
            )}
          </Fact>
          {selectedText === null ? null : (
            <Fact label={<T>Account</T>}>
              <span className="break-words">{selectedText}</span>
            </Fact>
          )}
          {connectedAt === null || Number.isNaN(connectedAt.getTime()) ? null : (
            <Fact label={<T>Connected on</T>}>
              {connectedAt.toLocaleDateString(locale, { dateStyle: "long" })}
            </Fact>
          )}
          {labels.length === 0 ? null : (
            <Fact label={<T>Category</T>}>
              {labels.map((label) => (
                <div key={label}>{label}</div>
              ))}
            </Fact>
          )}
          <Fact label={<T>More info</T>}>
            <div className="flex flex-col gap-1.5">
              {app.site === null ? null : (
                <OutLink href={app.site}>{gt`${{ name }} website`}</OutLink>
              )}
              {yunoo === null ? (
                <OutLink href={`https://composio.dev/toolkits/${encodeURIComponent(app.slug)}`}>
                  {gt`${{ name }} on Composio`}
                </OutLink>
              ) : (
                <button
                  type="button"
                  className="w-fit cursor-pointer text-start underline decoration-border underline-offset-4 hover:decoration-foreground"
                  onClick={() => void navigate(connectionSettings(environmentId, yunoo))}
                >
                  {gt`${{ name }} settings`}
                </button>
              )}
            </div>
          </Fact>
        </aside>
      </div>
      {near.length === 0 || !hasActionsRead ? null : (
        <div className="mt-16 border-t pt-10">
          <CatalogSection title={<T>Related apps</T>}>
            <AppRows
              environmentId={environmentId}
              bots={new Map(bots.map((bot) => [bot.id, bot]))}
              logos={view.logos}
              apps={near}
            />
          </CatalogSection>
        </div>
      )}
    </div>
  );
}

/** One app of the Atelier: its accounts, the bots that have it, and what they can do with it. */
export function AppPage(props: { readonly slug: string; readonly env: string | undefined }) {
  const gt = useGT();
  const navigate = useNavigate();
  const { environmentId, connected } = useAtelierEnvironment(props.env);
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
      <CatalogPage
        area="atelier"
        breadcrumbLabel={gt`Atelier breadcrumb`}
        breadcrumb={
          <AtelierBreadcrumb
            current={app?.name ?? props.slug}
            search={{ ...(environmentId === null ? {} : { env: environmentId }), tab: "apps" }}
          />
        }
        headerEnd={
          <>
            <AtelierEnvironmentPicker
              environmentId={environmentId}
              connected={connected}
              onChange={(env) =>
                void navigate({
                  to: "/atelier/apps/$slug",
                  params: { slug: props.slug },
                  search: { env },
                  replace: true,
                })
              }
            />
            {environmentId === null ||
            app === undefined ||
            app.yunoo !== null ||
            !view.ownLoaded ? null : (
              <AppMenu
                environmentId={environmentId}
                app={app}
                accounts={view.accounts.filter((account) => account.app === app.slug)}
              />
            )}
          </>
        }
      >
        {environmentId === null ? (
          <p className="text-sm text-muted-foreground">
            <T>No computer is connected.</T>
          </p>
        ) : !shown ? (
          <p className="text-sm text-muted-foreground">
            <T>This computer does not show apps.</T>
          </p>
        ) : app !== undefined && view.ownLoaded && protectionLoaded ? (
          <AppBody key={`${environmentId} ${app.slug}`} {...{ environmentId, app, view }} />
        ) : !view.ownLoaded || !protectionLoaded || view.catalogLoading ? (
          <p className="text-sm text-muted-foreground">
            <T>Reading your apps…</T>
          </p>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">
              <T>
                No app is named <Var>{props.slug}</Var> here.
              </T>
            </p>
            <AppsNotice view={view} />
          </>
        )}
      </CatalogPage>
    </AppEntryPoints>
  );
}
