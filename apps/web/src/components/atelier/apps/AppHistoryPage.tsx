import { isAtomCommandOutcomeUnknown } from "@yunoo/client-runtime/state/runtime";
import type { EnvironmentId } from "@yunoo/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { type ReactNode, useState } from "react";

import { cn } from "~/lib/utils";
import { appEnvironment } from "~/state/apps";
import { useBotsOf } from "~/state/bots";
import { useAtomCommand } from "~/state/use-atom-command";
import { CatalogPage } from "../../catalog/Catalog";
import { Button } from "../../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../../ui/select";
import { AtelierEnvironmentPicker, useAtelierEnvironment } from "../AtelierEnvironment";
import { AtelierBreadcrumb } from "../AtelierPage";
import { AppHistoryLines } from "./AppHistoryLines";
import { AppsConfirmDialog } from "./AppsConfirmDialog";
import { CutAppsDialog, RestoreAppsDialog } from "./AppsCutDialogs";
import type { AppHistorySearch } from "./appHistory.logic";
import { useAppHistory } from "./useAppHistory";
import { type AppsCut, useAppsCut, useCutTime, useKeepsAppHistory } from "./useAppsCut";
import { type AtelierAppsView, useAppsShown, useAtelierApps } from "./useAtelierApps";

const ALL = "";

function Filter(props: {
  readonly label: string;
  readonly all: string;
  readonly value: string;
  readonly options: ReadonlyArray<{ readonly value: string; readonly name: string }>;
  readonly onChange: (value: string | undefined) => void;
}) {
  const { all, options, value } = props;
  return (
    <Select
      value={value}
      onValueChange={(next) => props.onChange(next === null || next === ALL ? undefined : next)}
    >
      <SelectTrigger className="w-auto min-w-0 max-w-full" aria-label={props.label}>
        <SelectValue>
          {value === ALL ? all : (options.find((each) => each.value === value)?.name ?? value)}
        </SelectValue>
      </SelectTrigger>
      <SelectPopup>
        <SelectItem value={ALL}>{all}</SelectItem>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.name}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

function CutSince(props: { readonly cut: AppsCut }) {
  const gt = useGT();
  const time = useCutTime(props.cut.at);
  return (
    <p role="status" className="text-base text-warning-foreground">
      {gt`Your apps connected through Composio have been cut since ${{ time }}. No bot can use them.`}
    </p>
  );
}

function ClearHistoryDialog(props: {
  readonly environmentId: EnvironmentId;
  readonly onCleared: () => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const clear = useAtomCommand(appEnvironment.clearHistory, { reportFailure: false });
  const confirm = async () => {
    const result = await clear({ environmentId: props.environmentId, input: {} });
    props.onCleared();
    return result._tag === "Success"
      ? null
      : isAtomCommandOutcomeUnknown(result)
        ? gt`The connection was lost: check the history before trying again.`
        : gt`The history could not be erased. Try again.`;
  };
  return (
    <AppsConfirmDialog
      destructive
      title={<T>Erase the history?</T>}
      description={gt`Every line is erased for good, for all your bots and all your apps.`}
      action={<T context="the history of apps, for good">Erase</T>}
      onConfirm={confirm}
      onClose={props.onClose}
    >
      <p className="text-sm text-muted-foreground">
        <T>
          What your bots may do does not change, and your conversations with them stay. Yunoo still
          keeps which task used which account, and when.
        </T>
      </p>
    </AppsConfirmDialog>
  );
}

export function HistoryBody(props: {
  readonly environmentId: EnvironmentId;
  readonly search: AppHistorySearch;
  readonly onSearch: (search: AppHistorySearch) => void;
  readonly view: AtelierAppsView;
}) {
  const gt = useGT();
  const { environmentId, onSearch, search, view } = props;
  const [asking, setAsking] = useState<"cut" | "restore" | "clear" | null>(null);
  const known = useBotsOf(environmentId).bots;
  const status = useAppsCut(environmentId);
  const history = useAppHistory(environmentId, {
    ...(search.bot === undefined ? {} : { botId: search.bot }),
    ...(search.app === undefined ? {} : { app: search.app }),
  });
  const { lines } = history;
  const every = [...view.own, ...view.others];
  const apps = new Map(every.map((app) => [app.slug, app]));
  const appName = (slug: string) => apps.get(slug)?.name ?? slug;
  // Partly known, the list would leave out apps that are cut too.
  const connected =
    view.ownLoaded && view.problem === null && view.error === null
      ? [...new Set(view.accounts.map((account) => account.app))].map(appName)
      : [];
  const filtered = search.bot !== undefined || search.app !== undefined;
  // Shown together: the line about the cut would push what is under it.
  const ready = status.loaded && (lines !== null || history.failed);

  let body: ReactNode;
  if (!ready) {
    body = (
      <p className="text-sm text-muted-foreground">
        <T>Reading the history…</T>
      </p>
    );
  } else if (lines === null) {
    body = (
      <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
        <T>The history could not be read.</T>
        <Button size="sm" variant="outline" onClick={history.refresh}>
          <T>Try again</T>
        </Button>
      </div>
    );
  } else {
    body = (
      <>
        {lines.calls.length === 0 && !filtered ? null : (
          <div className="flex flex-wrap gap-2">
            <Filter
              label={gt`Filter by bot`}
              all={gt`All bots`}
              value={search.bot ?? ALL}
              options={history.bots.map((bot) => ({
                value: bot.id,
                name: known.find((each) => each.id === bot.id)?.name ?? bot.name,
              }))}
              onChange={(id) =>
                onSearch({ ...search, bot: history.bots.find((bot) => bot.id === id)?.id })
              }
            />
            <Filter
              label={gt`Filter by app`}
              all={gt`All apps`}
              value={search.app ?? ALL}
              options={history.apps.map((slug) => ({ value: slug, name: appName(slug) }))}
              onChange={(app) => onSearch({ ...search, app })}
            />
          </div>
        )}
        {history.failed ? (
          <p role="alert" className="text-sm text-destructive-foreground">
            <T>The history could not be read again: it may be out of date.</T>
          </p>
        ) : null}
        <div
          aria-busy={history.changing}
          className={cn("flex flex-col", history.changing && "opacity-60")}
        >
          {lines.calls.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {filtered ? <T>Nothing matches these filters.</T> : <T>The history is empty.</T>}
            </p>
          ) : (
            <AppHistoryLines
              heading="h2"
              environmentId={environmentId}
              calls={lines.calls}
              bots={known}
              apps={apps}
              logos={view.logos}
            />
          )}
          {lines.next === undefined ? null : (
            <Button
              variant="outline"
              className="mt-6 self-center"
              disabled={history.loadingOlder || history.changing}
              onClick={history.loadOlder}
            >
              <T>Show more</T>
            </Button>
          )}
          {history.olderFailed ? (
            <p role="alert" className="mt-3 self-center text-sm text-destructive-foreground">
              <T>What came before could not be read. Try again.</T>
            </p>
          ) : null}
        </div>
        <footer className="flex flex-col items-start gap-3 text-sm text-muted-foreground">
          <p className="max-w-[75ch]">
            <T>
              Each line is erased after 30 days. Until then it keeps the words of a search, the name
              of what a bot creates and the channel it writes in. It never keeps the content of your
              messages and documents, nor the titles of what a bot reads.
            </T>
          </p>
          <p className="max-w-[75ch]">
            <T>
              Linear, GitHub and Jira, which Yunoo connects itself, are not listed here, nor are the
              servers added by hand.
            </T>
          </p>
          {lines.calls.length === 0 && !filtered ? null : (
            <Button
              size="sm"
              variant="ghost-muted"
              className="-ms-2"
              onClick={() => setAsking("clear")}
            >
              <T>Erase the history</T>
            </Button>
          )}
        </footer>
      </>
    );
  }
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-4">
        <div className="min-w-0 flex-1 basis-72">
          <h1 className="text-3xl leading-tight font-semibold tracking-tight">
            <T>Apps history</T>
          </h1>
          <p className="mt-1.5 text-base text-muted-foreground">
            <T>What your bots did in your apps, these last 30 days.</T>
          </p>
        </div>
        {/* Its place is kept until it is known which of the two it is. */}
        <span className={cn("shrink-0", !ready && "invisible")}>
          {status.cut === null ? (
            <Button variant="destructive-outline" onClick={() => setAsking("cut")}>
              <T>Cut all apps</T>
            </Button>
          ) : (
            <Button onClick={() => setAsking("restore")}>
              <T context="give the bots their apps back">Restore</T>
            </Button>
          )}
        </span>
      </div>
      <div className="-mt-3 flex flex-col gap-7">
        {!ready ? null : status.cut !== null ? (
          <CutSince cut={status.cut} />
        ) : status.failed ? (
          <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
            <T>Yunoo could not tell whether your apps are cut.</T>
            <Button size="sm" variant="outline" onClick={status.refresh}>
              <T>Try again</T>
            </Button>
          </div>
        ) : null}
        {body}
      </div>
      {asking === "cut" ? (
        <CutAppsDialog
          environmentId={environmentId}
          apps={connected}
          onClose={() => setAsking(null)}
        />
      ) : asking === "restore" ? (
        <RestoreAppsDialog environmentId={environmentId} onClose={() => setAsking(null)} />
      ) : asking === "clear" ? (
        <ClearHistoryDialog
          environmentId={environmentId}
          onCleared={history.refresh}
          onClose={() => setAsking(null)}
        />
      ) : null}
    </>
  );
}

/** What every bot did in the apps, and the switch that cuts them all. */
export function AppHistoryPage(props: { readonly search: AppHistorySearch }) {
  const gt = useGT();
  const navigate = useNavigate();
  const { environmentId, connected } = useAtelierEnvironment(props.search.env);
  const shown = useAppsShown(environmentId);
  const kept = useKeepsAppHistory(environmentId);
  const view = useAtelierApps(shown && kept ? environmentId : null);
  const open = (search: AppHistorySearch) =>
    void navigate({ to: "/atelier/history", search, replace: true });
  return (
    <CatalogPage
      area="atelier"
      breadcrumbLabel={gt`Atelier breadcrumb`}
      breadcrumb={
        <AtelierBreadcrumb
          current={gt`Apps history`}
          search={{ ...(environmentId === null ? {} : { env: environmentId }), tab: "apps" }}
        />
      }
      headerEnd={
        <AtelierEnvironmentPicker
          environmentId={environmentId}
          connected={connected}
          onChange={(env) => open({ env })}
        />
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
      ) : !kept ? (
        <p className="text-sm text-muted-foreground">
          <T>Yunoo on this computer is too old to keep a history of apps. Update it first.</T>
        </p>
      ) : (
        <HistoryBody
          key={environmentId}
          environmentId={environmentId}
          search={props.search}
          onSearch={open}
          view={view}
        />
      )}
    </CatalogPage>
  );
}
