import type { DesignVersion, EnvironmentId } from "@yunoo/contracts";
import { part, plural, T, useGT } from "gt-react";
import { BotIcon, CopyIcon, HistoryIcon, UserIcon, XIcon } from "lucide-react";

import { BotFace } from "~/components/bots/BotFace";
import { Button } from "~/components/ui/button";
import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { Spinner } from "~/components/ui/spinner";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useClientSettings } from "~/hooks/useSettings";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { cn } from "~/lib/utils";
import { useBotsOf } from "~/state/bots";
import { formatShortTimestamp } from "~/timestampFormat";

import { pageName } from "./DesignPages";
import type { DesignHistoryFailure, useDesignHistory } from "./useDesignHistory";

type History = ReturnType<typeof useDesignHistory>;

const dayOf = (iso: string) => new Date(iso).toDateString();

/** How the times of versions are written: `day` is null for today. */
function useVersionTimes() {
  const format = useClientSettings((settings) => settings.timestampFormat);
  const locale = useFormattingLocale();
  const now = new Date(`${useNowMinute()}Z`);
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  return {
    time: (iso: string) => formatShortTimestamp(iso, format),
    isToday: (iso: string) => dayOf(iso) === now.toDateString(),
    isYesterday: (iso: string) => dayOf(iso) === yesterday.toDateString(),
    day: (iso: string) => {
      const date = new Date(iso);
      const year = date.getFullYear() === now.getFullYear() ? undefined : ("numeric" as const);
      return new Intl.DateTimeFormat(locale, { day: "numeric", month: "long", year }).format(date);
    },
  };
}

export function DesignHistoryButton({ history }: { readonly history: History | null }) {
  const gt = useGT();
  const isOpen = history?.isOpen ?? false;
  return (
    <SharedTooltipTrigger
      side="bottom"
      label={gt({ context: "versions of a design" })`History`}
      render={
        <Button
          size="icon-sm"
          variant="ghost-muted"
          aria-label={gt({ context: "versions of a design" })`History`}
          aria-pressed={isOpen}
          data-pressed={isOpen ? "" : undefined}
          disabled={history === null || !history.isReady || history.work !== null}
          onClick={() => history?.toggle(!isOpen)}
        />
      }
    >
      <HistoryIcon />
    </SharedTooltipTrigger>
  );
}

/** Says that the canvas shows the past. */
export function DesignHistoryBanner({ version }: { readonly version: DesignVersion }) {
  const gt = useGT();
  const times = useVersionTimes();
  const at = version.endedAt;
  const time = times.time(at);
  const day = times.day(at);
  return (
    <div role="status" className="absolute inset-x-0 top-0 z-10 bg-background text-sm">
      <p className="border-info/24 border-b bg-info/16 px-4 py-2 text-center">
        {times.isToday(at)
          ? gt`Version from ${{ time }}. Nothing is changed until you restore it.`
          : gt`Version from ${{ day }} at ${{ time }}. Nothing is changed until you restore it.`}
      </p>
    </div>
  );
}

export function DesignHistoryPanel({
  history,
  environmentId,
  readOnly,
  isNewer,
}: {
  readonly history: History;
  readonly environmentId: EnvironmentId;
  readonly readOnly: boolean;
  /** A newer version of Yunoo made the file. */
  readonly isNewer: boolean;
}) {
  const gt = useGT();
  const times = useVersionTimes();
  const { versions, looking, work } = history;
  const canAct = history.isPast && work === null;
  const days: Array<{ readonly day: string; readonly versions: Array<DesignVersion> }> = [];
  for (const version of versions ?? []) {
    const day = dayOf(version.endedAt);
    const last = days.at(-1);
    if (last?.day === day) last.versions.push(version);
    else days.push({ day, versions: [version] });
  }
  return (
    <aside
      aria-label={gt({ context: "versions of a design" })`History`}
      className="flex h-1/2 min-h-0 shrink-0 flex-col border-border border-t bg-background @min-[40rem]/design:h-auto @min-[40rem]/design:w-65 @min-[40rem]/design:border-s @min-[40rem]/design:border-t-0"
    >
      <div className="flex h-11 shrink-0 items-center justify-between border-border border-b ps-4 pe-2">
        <h2 className="font-medium text-sm">
          <T context="versions of a design">History</T>
        </h2>
        <Button
          size="icon-sm"
          variant="ghost-muted"
          aria-label={gt`Close the history`}
          disabled={work !== null}
          onClick={() => history.toggle(false)}
        >
          <XIcon />
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {history.listFailed ? (
          <div className="flex flex-col items-start gap-2 p-2 text-muted-foreground text-sm">
            <p>
              <T>The history could not be read.</T>
            </p>
            <Button size="sm" variant="outline" onClick={history.retryList}>
              <T>Try again</T>
            </Button>
          </div>
        ) : null}
        {versions?.length === 0 ? (
          <p className="p-2 text-muted-foreground text-sm">
            <T>
              Nothing here yet. Each request to a bot and each series of changes by hand adds a
              version.
            </T>
          </p>
        ) : null}
        {days.map(({ day, versions: ofDay }) => {
          const { endedAt } = ofDay[0]!;
          return (
            <section key={day} className="pb-2">
              <h3 className="px-2 pt-2 pb-1 text-muted-foreground text-xs">
                {times.isToday(endedAt)
                  ? gt({ context: "heading of a list, the current day" })`Today`
                  : times.isYesterday(endedAt)
                    ? gt({ context: "the day before today, in a list" })`Yesterday`
                    : times.day(endedAt)}
              </h3>
              <ul className="flex flex-col gap-0.5">
                {ofDay.map((version) => {
                  const isNow = version === versions![0];
                  const isShown = isNow ? looking === null : looking?.id === version.id;
                  return (
                    <li key={version.id}>
                      <VersionRow
                        version={version}
                        environmentId={environmentId}
                        isNow={isNow}
                        isShown={isShown}
                        disabled={work !== null}
                        isLoading={
                          isShown && !isNow && !history.isPast && history.readFailure === null
                        }
                        onShow={() => history.lookAt(isNow ? null : version)}
                      />
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>
      {looking === null ? null : (
        <div className="flex shrink-0 flex-col gap-2 border-border border-t p-3">
          {history.readFailure === null ? null : (
            <div role="alert" className="flex flex-col items-start gap-2 text-xs">
              <p>
                {history.readFailure === "gone"
                  ? gt`This version is no longer kept. Nothing was changed.`
                  : gt`This version could not be opened. Check the connection, then try again.`}
              </p>
              {history.readFailure === "gone" ? null : (
                <Button size="xs" variant="outline" onClick={history.retryRead}>
                  <T>Try again</T>
                </Button>
              )}
              <Button size="xs" variant="outline" onClick={() => history.lookAt(null)}>
                <T>See the design as it is now</T>
              </Button>
            </div>
          )}
          {history.failure === null ? null : (
            <FailureNote failure={history.failure} onShowNow={() => history.lookAt(null)} />
          )}
          {readOnly || isNewer ? (
            <p className="text-muted-foreground text-xs">
              {isNewer
                ? gt`A newer version of Yunoo made this design. Update this server to change it.`
                : gt`This device can look at designs, not change them.`}
            </p>
          ) : (
            <>
              <Button size="sm" disabled={!canAct} onClick={() => void history.restore()}>
                {work === "restore" ? <Spinner /> : null}
                <T>Restore this version</T>
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={!canAct}
                onClick={() =>
                  void history.copy((page) => {
                    const name = pageName(page) ?? gt`Untitled`;
                    const time = times.time(looking.endedAt);
                    return gt`${{ name }}, copy from ${{ time }}`;
                  })
                }
              >
                {work === "copy" ? <Spinner /> : <CopyIcon />}
                <T>Make a copy of it</T>
              </Button>
            </>
          )}
        </div>
      )}
    </aside>
  );
}

function FailureNote({
  failure,
  onShowNow,
}: {
  readonly failure: DesignHistoryFailure;
  readonly onShowNow: () => void;
}) {
  const gt = useGT();
  return (
    <div role="alert" className="flex flex-col items-start gap-2 text-xs">
      <p>
        {failure === "changed"
          ? gt`The design changed while you were looking at this version. Nothing was restored. Look at it as it is now, then choose again.`
          : failure === "gone"
            ? gt`This version is no longer kept. Nothing was changed.`
            : failure === "refused"
              ? gt`The server refused this change.`
              : gt`The server did not answer. Look at the design as it is now to see whether it changed.`}
      </p>
      {failure === "changed" || failure === "lost" ? (
        <Button size="xs" variant="outline" onClick={onShowNow}>
          <T>See the design as it is now</T>
        </Button>
      ) : null}
    </div>
  );
}

function VersionRow({
  version,
  environmentId,
  isNow,
  isShown,
  isLoading,
  disabled,
  onShow,
}: {
  readonly version: DesignVersion;
  readonly environmentId: EnvironmentId;
  readonly isNow: boolean;
  readonly isShown: boolean;
  readonly isLoading: boolean;
  readonly disabled: boolean;
  readonly onShow: () => void;
}) {
  const gt = useGT();
  const times = useVersionTimes();
  const { bots } = useBotsOf(environmentId);
  const { by, changes, kind, sourceAt } = version;
  const bot = by.type === "bot" ? (bots.find(({ id }) => id === by.botId) ?? null) : null;
  const author = by.type === "owner" ? gt`You` : (bot?.name ?? gt`A deleted bot`);
  const time = sourceAt === null ? "" : times.time(sourceAt);
  const count = gt`${plural({ count: changes }, { one: part`${{ count: changes }} change`, other: part`${{ count: changes }} changes` })}`;
  const title =
    kind === "restored"
      ? gt`Version from ${{ time }} restored`
      : kind === "copied"
        ? gt`Copy of the version from ${{ time }}`
        : kind === "joined"
          ? gt`Pages of a thread added`
          : kind === "undone"
            ? gt`Changes of a bot undone`
            : kind === "earlier"
              ? gt`Earlier drawing`
              : (version.title ??
                (by.type === "owner" ? gt`Changes by hand` : gt`Changes by ${{ author }}`));
  const detail = isNow ? title : by.type === "bot" ? author : kind === "drawn" ? count : null;
  return (
    <button
      type="button"
      disabled={disabled}
      aria-current={isShown ? "true" : undefined}
      className={cn(
        "flex min-h-11 w-full cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-start outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        isShown && "bg-accent",
      )}
      onClick={onShow}
    >
      <span className="flex size-6 shrink-0 items-center justify-center">
        {bot !== null ? (
          <BotFace environmentId={environmentId} bot={bot} size={24} />
        ) : (
          <span className="flex size-6 items-center justify-center rounded-full bg-muted text-muted-foreground">
            {by.type === "owner" ? (
              <UserIcon className="size-3.5" />
            ) : (
              <BotIcon className="size-3.5" />
            )}
          </span>
        )}
      </span>
      <span className="sr-only">{author}</span>
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 text-sm">{isNow ? gt`Now` : title}</span>
        {detail === null ? null : (
          <span className="block truncate text-muted-foreground text-xs">{detail}</span>
        )}
      </span>
      <span className="flex h-4 min-w-10 shrink-0 items-center justify-end text-muted-foreground text-xs tabular-nums">
        {isLoading ? <Spinner className="size-3.5" /> : times.time(version.endedAt)}
      </span>
    </button>
  );
}
