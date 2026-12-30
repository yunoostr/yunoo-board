import { useNavigate } from "@tanstack/react-router";
import type { AppsProblem, Bot, EnvironmentId } from "@yunoo/contracts";
import { part, plural, T, useGT, useLocale, Var } from "gt-react";
import { type ReactNode, use, useState } from "react";

import { BotStack } from "../../catalog/BotStack";
import { CatalogColumns, CatalogRow, CatalogSection } from "../../catalog/Catalog";
import { ShelfOffer, ShelfTile, ShelvesContext } from "../../new-design/atelier/Shelf";
import { Button } from "../../ui/button";
import { AppLogo, BundledLogo } from "./AppLogo";
import { type AtelierApp, roundedCount } from "./atelierApps.logic";
import { useAppEntryPoints } from "./appEntryPoints";
import { AppsCutNotice } from "./AppsCutDialogs";
import { ServerRow } from "../servers/ServerRow";
import type { AtelierServer } from "../servers/useAtelierServers";
import type { AtelierAppsView } from "./useAtelierApps";

const HOME_POPULAR = 12;
/** Rows of the catalog shown at a time: it holds thousands. */
const PAGE = 60;
/** What Composio offers, for whoever has not connected it. */
const COMPOSIO_APPS = 2500;

interface AppListContext {
  readonly environmentId: EnvironmentId;
  readonly bots: ReadonlyMap<string, Bot>;
  readonly logos: string | null;
}

function AppRow(props: AppListContext & { readonly app: AtelierApp }) {
  const gt = useGT();
  const navigate = useNavigate();
  const { connections } = useAppEntryPoints();
  const onShelf = use(ShelvesContext);
  const { app, environmentId } = props;
  const open = () =>
    void navigate({
      to: "/atelier/apps/$slug",
      params: { slug: app.slug },
      search: { env: environmentId },
    });
  // Its page shows the wait; with several accounts lost, it is also where to choose one.
  const reconnect = () => {
    const [account, ...others] = app.connection?.lost ?? [];
    if (account !== undefined && others.length === 0) connections?.signIn(app, account);
    open();
  };
  const { connection, yunoo } = app;
  const count = connection?.accounts ?? 0;
  const note =
    connection === null
      ? app.needsOwnApp
        ? gt`needs your own ${{ name: app.name }} app`
        : undefined
      : count < 2
        ? undefined
        : app.slug === "linear"
          ? gt`${plural(
              { count },
              {
                one: part`${{ count }} workspace`,
                other: part`${{ count }} workspaces`,
              },
            )}`
          : gt`${plural(
              { count },
              { one: part`${{ count }} account`, other: part`${{ count }} accounts` },
            )}`;
  const lost =
    connection?.state === "expired"
      ? gt`Connection expired`
      : connection?.state === "stopped"
        ? gt`Connection stopped`
        : connection?.state === "unchecked"
          ? gt`Connection to check`
          : null;
  let trailing: ReactNode;
  if (connection === null) {
    trailing =
      !onShelf || app.noSignIn ? undefined : (
        <ShelfOffer>
          <T context="an app, a button that opens its page">Connect</T>
        </ShelfOffer>
      );
  } else if (lost !== null) {
    trailing = (
      <span className="flex shrink-0 items-center gap-3">
        <span className="text-sm text-warning-foreground">{lost}</span>
        {/* A service Yunoo connects itself is checked in its settings, which its page opens. */}
        {yunoo === null ? (
          <Button
            size="sm"
            variant="outline"
            aria-label={gt`Reconnect ${{ name: app.name }}`}
            onClick={reconnect}
          >
            <T context="an app">Reconnect</T>
          </Button>
        ) : null}
      </span>
    );
  } else if (connection.paused !== undefined) {
    trailing = (
      <span className="shrink-0 text-sm text-muted-foreground">
        <T context="an app">Paused</T>
      </span>
    );
  } else if (connection.bots === "all") {
    trailing = (
      <span className="shrink-0 text-sm text-muted-foreground">
        <T>All bots</T>
      </span>
    );
  } else {
    trailing = (
      <BotStack
        environmentId={environmentId}
        bots={connection.bots.flatMap((id) => props.bots.get(id) ?? [])}
      />
    );
  }
  const logo = <AppLogo app={app} logos={props.logos} />;
  return (
    <CatalogRow
      icon={onShelf ? <ShelfTile>{logo}</ShelfTile> : logo}
      name={app.name}
      note={note}
      description={app.description}
      stacks={lost !== null}
      trailing={trailing}
      onOpen={open}
    />
  );
}

/** Rows of apps, a page at a time. Give it a new `key` when its list is another one. */
export function AppRows(
  props: AppListContext & {
    readonly apps: ReadonlyArray<AtelierApp>;
    /** The servers added by hand, after the apps. */
    readonly servers?: ReadonlyArray<AtelierServer>;
    /** More apps, after the servers. */
    readonly others?: ReadonlyArray<AtelierApp>;
    /** Rows of another kind in the same list, after its own. */
    readonly after?: ReadonlyArray<ReactNode>;
  },
) {
  const { after = [], apps, servers = [], others = [], ...context } = props;
  const [limit, setLimit] = useState(PAGE);
  return (
    <>
      <CatalogColumns>
        {[
          ...apps.map((app) => <AppRow key={app.slug} app={app} {...context} />),
          ...servers.map((server) => (
            <ServerRow
              key={`server ${server.name}`}
              server={server}
              environmentId={context.environmentId}
              bots={context.bots}
            />
          )),
          ...others.map((app) => <AppRow key={app.slug} app={app} {...context} />),
          ...after,
        ].slice(0, limit)}
      </CatalogColumns>
      {apps.length + servers.length + others.length + after.length > limit ? (
        <Button
          variant="outline"
          className="mt-4 self-center"
          onClick={() => setLimit(limit + PAGE)}
        >
          <T>Show more</T>
        </Button>
      ) : null}
    </>
  );
}

export function OwnApps(
  props: AppListContext & {
    readonly apps: ReadonlyArray<AtelierApp>;
    readonly servers?: ReadonlyArray<AtelierServer>;
    readonly title?: ReactNode;
    /** Above the rows, when something stops some of them. */
    readonly notice?: ReactNode;
  },
) {
  const { notice, title, ...rows } = props;
  const count = props.apps.length + (props.servers?.length ?? 0);
  if (count === 0) return null;
  return (
    <CatalogSection title={title ?? <T>Your apps</T>} count={count}>
      {notice}
      <AppRows {...rows} />
    </CatalogSection>
  );
}

/** "2,600 and more", once Composio said how many there are, or before it is connected. */
export function useCatalogCount(view: AtelierAppsView): string {
  const gt = useGT();
  const locale = useLocale();
  const count = view.wholeCatalog
    ? roundedCount(view.own.length + view.others.length)
    : COMPOSIO_APPS;
  const number = new Intl.NumberFormat(locale).format(count);
  return count < 100 ? number : gt`${{ count: number }} and more`;
}

export function PopularApps(
  props: AppListContext & {
    readonly view: AtelierAppsView;
    readonly onShowAll: () => void;
  },
) {
  const { view, onShowAll, ...context } = props;
  const count = useCatalogCount(view);
  if (view.others.length === 0) return null;
  return (
    <CatalogSection title={<T>Popular apps</T>} count={count} onShowAll={onShowAll}>
      <AppRows {...context} apps={view.others.slice(0, HOME_POPULAR)} />
    </CatalogSection>
  );
}

const TASTE = ["gmail", "slack", "notion", "hubspot", "googledrive"];

/** One line for whoever has no key, or one that no longer works. */
function ConnectComposio(props: { readonly problem: AppsProblem }) {
  const gt = useGT();
  const locale = useLocale();
  const { connectComposio } = useAppEntryPoints();
  const count = new Intl.NumberFormat(locale).format(COMPOSIO_APPS);
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-3 rounded-2xl border px-5 py-4.5">
      <BundledLogo slug="composio" className="size-11 shrink-0" />
      <div className="min-w-0 flex-1 basis-60">
        <h2 className="text-base font-medium">
          {props.problem === "no-key" ? (
            <T>
              More than <Var>{count}</Var> apps with Composio
            </T>
          ) : props.problem === "rejected-key" ? (
            <T>Composio does not accept your key</T>
          ) : (
            <T>Your Composio key lacks a permission</T>
          )}
        </h2>
        {props.problem === "no-key" ? (
          <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            {TASTE.map((slug) => (
              <BundledLogo key={slug} slug={slug} className="size-4" />
            ))}
            <T>and all the others, with one key.</T>
          </div>
        ) : (
          <p className="mt-1 text-sm text-muted-foreground">
            <T>Some of your apps may not show until this is fixed.</T>
          </p>
        )}
      </div>
      {connectComposio === null ? null : (
        <Button
          variant="outline"
          onClick={() => connectComposio(props.problem === "no-key" ? "connect" : "change")}
        >
          {props.problem === "no-key" ? gt`Connect Composio` : gt`Change the key`}
        </Button>
      )}
    </div>
  );
}

/** What bots cannot use, and what keeps the apps from being complete, when something does. */
export function AppsNotice(props: { readonly view: AtelierAppsView }) {
  const { cut } = props.view;
  if (cut === null) return <AppsProblemNotice view={props.view} />;
  return (
    <div className="flex flex-col gap-4">
      <AppsCutNotice cut={cut} />
      <AppsProblemNotice view={props.view} />
    </div>
  );
}

function AppsProblemNotice(props: { readonly view: AtelierAppsView }) {
  const { error, problem, refresh, ownLoaded } = props.view;
  if (problem === "no-key" || problem === "rejected-key" || problem === "missing-permission") {
    return <ConnectComposio problem={problem} />;
  }
  if (problem === null && error === null) {
    return ownLoaded ? null : (
      <p className="px-2 text-sm text-muted-foreground">
        <T>Reading your apps…</T>
      </p>
    );
  }
  return (
    <div role="status" className="flex flex-wrap items-center gap-3 px-2 text-sm">
      <span className="text-muted-foreground">
        {error !== null ? (
          error
        ) : problem === "limit" ? (
          <T>Composio’s limit is reached: this list may be out of date.</T>
        ) : (
          <T>Composio does not answer: this list may be out of date.</T>
        )}
      </span>
      <Button size="sm" variant="outline" onClick={refresh}>
        <T>Try again</T>
      </Button>
    </div>
  );
}
