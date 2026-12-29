import type { AppAccount, Bot, BotId } from "@yunoo/contracts";
import { appAccountName } from "@yunoo/shared/appAccountName";
import { part, plural, select, T, useGT, useLocale, Var } from "gt-react";
import { ArrowUpRightIcon, TriangleAlertIcon } from "lucide-react";

import { AnimatedHeight } from "../../AnimatedHeight";
import { COMPOSIO_URL } from "../../composio/composioLinks";
import { Button } from "../../ui/button";
import { useAppAccountText } from "./appAccountText";
import { useAppEntryPoints } from "./appEntryPoints";
import { isUnderWay, SignInWait, useSignInOf } from "./AppSignInState";
import { type AtelierApp, pausedApps } from "./atelierApps.logic";

/** Names in one sentence: all of a few, else the first two and how many more. */
export function useNamesText() {
  const gt = useGT();
  const locale = useLocale();
  const list = new Intl.ListFormat(locale, { type: "conjunction" });
  return {
    bots: (names: ReadonlyArray<string>) =>
      names.length <= 4
        ? list.format(names)
        : gt`${{ names: names.slice(0, 2).join(", ") }} and ${{ count: names.length - 2 }} other bots`,
    apps: (names: ReadonlyArray<string>) =>
      names.length <= 4
        ? list.format(names)
        : gt`${{ names: names.slice(0, 3).join(", ") }} and ${{ count: names.length - 3 }} other apps`,
  };
}

/** Which bots lost the use of an account. They keep their right on it. */
export function useWithoutText() {
  const gt = useGT();
  const names = useNamesText();
  return (ids: ReadonlyArray<BotId>, bots: ReadonlyArray<Pick<Bot, "id" | "name">>) => {
    if (ids.length === 0) return gt`No bot uses it.`;
    const nameOf = new Map(bots.map((bot) => [bot.id, bot.name]));
    const known = ids.flatMap((id) => nameOf.get(id) ?? []);
    // Until every one has a name, as while the bots load, how many they are is still true.
    return known.length < ids.length
      ? gt`${plural(
          { count: ids.length },
          {
            one: part`${{ count: ids.length }} bot can no longer use it.`,
            other: part`${{ count: ids.length }} bots can no longer use it.`,
          },
        )}`
      : gt`${plural(
          { count: ids.length },
          {
            one: part`${{ names: names.bots(known) }} can no longer use it.`,
            other: part`${{ names: names.bots(known) }} can no longer use it.`,
          },
        )}`;
  };
}

/** The account the page's first button signs in again: the one on screen, else the first lost. */
export const lostAccount = (
  accounts: ReadonlyArray<AppAccount>,
  selected: AppAccount | undefined,
): AppAccount | undefined =>
  selected !== undefined && selected.status !== "connected"
    ? selected
    : accounts.find((account) => account.status !== "connected");

/** Under the app's description: why its bots cannot use it. */
export function AppTroubleLine(props: {
  readonly app: AtelierApp;
  readonly accounts: ReadonlyArray<AppAccount>;
  readonly selected: AppAccount | undefined;
  readonly bots: ReadonlyArray<Bot>;
}) {
  const gt = useGT();
  const locale = useLocale();
  const accountText = useAppAccountText();
  const without = useWithoutText();
  const { accounts, app, bots } = props;
  const lost = lostAccount(accounts, props.selected);
  const signIn = useSignInOf(app.slug, lost?.id);
  const lines: Array<string> = [];
  if (lost !== undefined && isUnderWay(signIn)) {
    lines.push(gt`Sign in with the same account: your bots keep their access.`);
  } else if (lost !== undefined) {
    const { lostAt, status } = lost;
    const name = accounts.length < 2 ? null : appAccountName(lost.id, accounts);
    const account = name === null ? null : accountText(name);
    if (lostAt === undefined) {
      lines.push(
        account === null
          ? gt`The connection has ${select({ status }, { expired: "expired", other: "stopped" })}.`
          : gt`The connection of ${{ account }} has ${select({ status }, { expired: "expired", other: "stopped" })}.`,
      );
    } else {
      const date = new Date(lostAt).toLocaleDateString(locale, { day: "numeric", month: "long" });
      lines.push(
        account === null
          ? gt`The connection has ${select({ status }, { expired: "expired", other: "stopped" })}, seen on ${{ date }}.`
          : gt`The connection of ${{ account }} has ${select({ status }, { expired: "expired", other: "stopped" })}, seen on ${{ date }}.`,
      );
    }
    lines.push(
      without(
        lost.bots.map((bot) => bot.id),
        bots,
      ),
    );
  }
  if (app.connection?.paused === "plan" && accounts.some(({ status }) => status === "connected")) {
    lines.push(
      gt`Your Composio plan has no calls left: no bot can use ${{ name: app.name }} until it has some again.`,
    );
  }
  return (
    <AnimatedHeight>
      {lines.length === 0 ? null : (
        <p role="status" className="pt-1.5 text-base text-warning-foreground">
          {lines.join(" ")}
        </p>
      )}
    </AnimatedHeight>
  );
}

/** Signs an account in again, or shows that it is under way. Nothing for whoever may not. */
export function ReconnectApp(props: {
  readonly app: Pick<AtelierApp, "slug" | "name" | "needsOwnApp">;
  readonly accountId: string;
}) {
  const { connections } = useAppEntryPoints();
  const { accountId, app } = props;
  const signIn = useSignInOf(app.slug, accountId);
  if (isUnderWay(signIn)) return <SignInWait signIn={signIn} />;
  if (connections === null) return null;
  return (
    <Button
      disabled={connections.isStarting(app.slug, accountId)}
      onClick={() => connections.signIn(app, accountId)}
    >
      <T>
        Reconnect <Var>{app.name}</Var>
      </T>
      <ArrowUpRightIcon aria-hidden />
    </Button>
  );
}

export function PlanLink() {
  return (
    <Button
      size="sm"
      variant="outline"
      render={<a href={COMPOSIO_URL} target="_blank" rel="noreferrer" />}
    >
      <T>See my plan</T>
      <ArrowUpRightIcon aria-hidden />
    </Button>
  );
}

/** Above the person's apps: which ones nothing goes through for now, and what to do about it. */
export function AppsPausedLine(props: { readonly apps: ReadonlyArray<AtelierApp> }) {
  const names = useNamesText();
  const { connectComposio } = useAppEntryPoints();
  const paused = pausedApps(props.apps);
  const why = paused[0]?.connection?.paused;
  const list = names.apps(paused.map((app) => app.name));
  return (
    <AnimatedHeight>
      {why === undefined ? null : (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-2 py-3 text-sm">
          <p role="status" className="flex min-w-0 flex-1 basis-60 items-start gap-2.5">
            <TriangleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
            <span className="min-w-0">
              {why === "plan" ? (
                <T>
                  Your Composio plan has no calls left. Paused until it has some again:{" "}
                  <Var>{list}</Var>.
                </T>
              ) : (
                <T>
                  Composio no longer accepts your key. Paused until it is put back:{" "}
                  <Var>{list}</Var>.
                </T>
              )}
            </span>
          </p>
          {why === "plan" ? (
            <PlanLink />
          ) : connectComposio === null ? null : (
            <Button size="sm" variant="outline" onClick={() => connectComposio("change")}>
              <T>Put the key back</T>
            </Button>
          )}
        </div>
      )}
    </AnimatedHeight>
  );
}
