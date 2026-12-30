import { useNavigation } from "@react-navigation/native";
import type { EnvironmentId } from "@yunoo/contracts";
import { providerClients } from "@yunoo/client-runtime/provider-clients";
import {
  displayLimitWindows,
  remainingPercent,
  resetCountdown,
  type LimitAccount,
  type LimitPool,
  type LimitPoolWindow,
} from "@yunoo/shared/usageLimits";
import { cursorUsageWindowDetails } from "@yunoo/shared/usageLimitsCopy";
import { T, useGT, useMessages, Var } from "gt-react-native";
import { Pressable, View } from "react-native";

import { accountName, useSubscriptionLimits } from "../../features/usage/UsageLimitsPooled";
import { resetLabels } from "../../features/usage/UsageLimitsSection";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { ND } from "../metrics";
import { NdRow, NdSectionTitle } from "../NdRow";
import { NdText } from "../NdText";
import { restartMoment } from "./usage-view";

type LimitWindow = Parameters<typeof remainingPercent>[0];

const usedPercent = (window: LimitWindow) => 100 - remainingPercent(window);

function useRestartLabel(now: number) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  return (window: LimitWindow | undefined): string | undefined => {
    const countdown = window ? resetCountdown(window, now) : null;
    if (!window || countdown === null) return undefined;
    if (countdown.kind !== "in") return resetLabels(window, now, m)?.full;
    const { kind, label } = restartMoment(now + countdown.ms, now, locale);
    if (kind === "time") return gt({ context: "usage limit" })`Restarts at ${{ time: label }}`;
    if (kind === "weekday")
      return gt({ context: "usage limit" })`Restarts on ${{ weekday: label }}`;
    return gt({ context: "usage limit" })`Restarts on ${{ date: label }}`;
  };
}

function LimitWindowRows(props: {
  readonly pool: LimitPool;
  readonly window: LimitPoolWindow;
  readonly now: number;
  readonly environmentIds: readonly string[] | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const restartLabel = useRestartLabel(props.now);
  const { pool, window } = props;
  const details =
    pool.driver === "cursor" ? cursorUsageWindowDetails(window.id, pool, m) : undefined;
  const label = details?.label ?? window.label;
  const used = 100 - window.remainingPercent;
  const members = window.columns.flatMap((column) => (column.window ? [column] : []));
  const only = members.length === 1 ? members[0] : undefined;
  const next = window.resets.find((reset) => reset.at > props.now && reset.restoresPercent > 0);
  const restart = restartLabel(only?.window ?? next?.member.window);
  const openAccount = (account: LimitAccount) =>
    navigation.navigate("SettingsUsageAccount", {
      accountKey: account.key,
      windowId: window.id,
      windowKind: window.kind,
      environmentIds: props.environmentIds,
    });
  const body = (
    <>
      <View className="flex-row items-baseline" style={{ gap: 12 }}>
        <NdText className="min-w-0 flex-1">{label}</NdText>
        <NdText className="tabular-nums">{gt`${{ used }}%`}</NdText>
      </View>
      <View
        className="overflow-hidden rounded-full bg-nd-fill"
        style={{ height: 8, marginTop: 9, marginBottom: 8 }}
      >
        <View className="h-full rounded-full bg-nd-strong" style={{ width: `${used}%` }} />
      </View>
      {restart ? (
        <NdText size="secondary" className="text-nd-muted">
          {restart}
        </NdText>
      ) : null}
      {details?.description ? (
        <NdText size="secondary" className="text-nd-muted">
          {details.description}
        </NdText>
      ) : null}
    </>
  );
  const style = { paddingHorizontal: ND.gutter, paddingTop: 8, paddingBottom: 14 };
  const spoken = [label, gt`${{ used }}% used`, restart, details?.description]
    .filter(Boolean)
    .join(", ");
  if (only) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={spoken}
        accessibilityHint={gt`Show account details`}
        onPress={() => openAccount(only.account)}
        className="active:opacity-55"
        style={style}
      >
        {body}
      </Pressable>
    );
  }
  return (
    <View>
      <View accessible accessibilityLabel={spoken} style={style}>
        {body}
      </View>
      {members.map((member) => (
        <NdRow
          key={member.account.key}
          title={accountName(member.account, m)}
          subtitle={restartLabel(member.window)}
          trailing={gt`${{ used: usedPercent(member.window) }}%`}
          chevron
          onPress={() => openAccount(member.account)}
        />
      ))}
    </View>
  );
}

/** What is already used of each subscription, and when it starts again. */
export function UsageLimits(props: {
  readonly now: number;
  readonly failedLabels: readonly string[];
  readonly selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null;
}) {
  const gt = useGT();
  const restartLabel = useRestartLabel(props.now);
  const { now, failedLabels, selectedEnvironmentIds } = props;
  const { hasEnvironment, pools, quotaSources, notices, externalLinks } = useSubscriptionLimits(
    selectedEnvironmentIds,
    now,
  );
  const environmentIds = selectedEnvironmentIds === null ? null : [...selectedEnvironmentIds];
  const empty =
    pools.length + quotaSources.length + notices.length + externalLinks.length === 0 &&
    failedLabels.length === 0;
  return (
    <View>
      {empty && hasEnvironment ? (
        <NdText
          size="secondary"
          className="text-nd-muted"
          style={{ paddingHorizontal: ND.gutter, paddingTop: 22 }}
        >
          {gt`No provider on the selected environments reports subscription limits.`}
        </NdText>
      ) : null}
      {pools.map((pool) => {
        const provider = providerClients.get(pool.driver)?.label ?? pool.driver;
        return (
          <View key={pool.driver}>
            <NdSectionTitle>{gt`Already used at ${{ provider }}`}</NdSectionTitle>
            {displayLimitWindows(pool).map((window) => (
              <LimitWindowRows
                key={`${window.kind}:${window.id}`}
                pool={pool}
                window={window}
                now={now}
                environmentIds={environmentIds}
              />
            ))}
          </View>
        );
      })}
      {quotaSources.map((source) => (
        <View key={source.key}>
          <NdSectionTitle>{source.label}</NdSectionTitle>
          {source.quotaAccounts?.flatMap((account) =>
            account.windows.map((window) => (
              <NdRow
                key={`${account.id}:${window.id}`}
                title={`${account.label}, ${window.label}`}
                subtitle={restartLabel(window)}
                trailing={gt`${{ used: usedPercent(window) }}%`}
              />
            )),
          )}
        </View>
      ))}
      {externalLinks.length > 0 ? <NdSectionTitle>{gt`Manage usage`}</NdSectionTitle> : null}
      {externalLinks.map((link) => (
        <NdRow
          key={link.url}
          title={link.label}
          subtitle={[link.accounts.join(", "), link.message].filter(Boolean).join("\n")}
          chevron
          onPress={() => void tryOpenExternalUrl(link.url)}
        />
      ))}
      {notices.length > 0 || failedLabels.length > 0 ? (
        <View
          accessible
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          style={{ paddingHorizontal: ND.gutter, paddingTop: 14, gap: 4 }}
        >
          {notices.map((notice) => (
            <NdText key={notice} size="secondary" className="text-nd-muted">
              {notice}
            </NdText>
          ))}
          {failedLabels.length > 0 ? (
            <NdText size="secondary" className="text-nd-muted">
              <T>
                <Var>{failedLabels.join(", ")}</Var> could not refresh limits. Showing the last
                known values.
              </T>
            </NdText>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
