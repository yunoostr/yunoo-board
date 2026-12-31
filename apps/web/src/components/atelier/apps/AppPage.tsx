import type { AppAccess, AppAccount, Bot, EnvironmentId } from "@yunoo/contracts";
import { appAccountName, appAccountOrder } from "@yunoo/shared/appAccountName";
import { part, plural, T, useGT } from "gt-react";
import { ArrowUpRightIcon, CheckIcon, ChevronDownIcon } from "~/icons";
import { type ReactNode, useState } from "react";

import { cn } from "~/lib/utils";
import { appEnvironment } from "~/state/apps";
import { useBotLayouts, useBotsOf } from "~/state/bots";
import { useEnvironmentQuery } from "~/state/query";
import { BotPicker } from "../../catalog/BotPicker";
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
import {
  type ReadAbility,
  readAbilities,
  type WriteAbility,
  writeAbilities,
} from "./appActions.logic";
import { useAppAccountText } from "./appAccountText";
import { useAppCategoryLabels } from "./appCategories";
import { useAppEntryPoints } from "./appEntryPoints";
import {
  ConnectButton,
  isUnderWay,
  SignInNote,
  SignInWait,
  useCanConnect,
  useSignInOf,
} from "./AppSignInState";
import { lostAccount, ReconnectApp } from "./AppTrouble";
import { type AtelierApp, relatedApps } from "./atelierApps.logic";
import type { YunooApp } from "./knownApps";
import { useAppAccess } from "./useAppAccess";
import { type AtelierAppsView, withoutKey } from "./useAtelierApps";

const NEAR = 4;
const EMPTY_LAYOUT = { ungrouped: [], groups: [] };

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
        <MenuRadioGroup
          value={access}
          onValueChange={(value) => {
            if (value !== access && (value === "read" || value === "write")) props.onChange(value);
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
        <MenuItem variant="destructive" onClick={() => props.onChange("none")}>
          <T context="take an app away from a bot">Remove</T>
        </MenuItem>
      </MenuPopup>
    </Menu>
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

/** What there is to do first with the app: connect it, finish signing in, or give it to a bot. */
export function AppAction(props: {
  readonly environmentId: EnvironmentId;
  readonly app: AtelierApp;
  readonly view: AtelierAppsView;
  readonly bots: ReadonlyArray<Bot>;
  readonly accounts: ReadonlyArray<AppAccount>;
  readonly selected: AppAccount | undefined;
  readonly access: ReturnType<typeof useAppAccess>;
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
        label={gt`Give to a bot`}
        environmentId={environmentId}
        account={selected}
        bots={props.bots}
        access={access}
      />
    );
  }
  return <AppState app={app} />;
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
