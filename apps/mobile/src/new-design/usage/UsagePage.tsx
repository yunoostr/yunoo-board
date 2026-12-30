import { useIsFocused } from "@react-navigation/native";
import type { UsageProviderKind } from "@yunoo/contracts";
import { formatPercent, formatTokens, formatUsd } from "@yunoo/shared/usageFormat";
import { msg, T, useGT, useMessages, Var } from "gt-react-native";
import { useRef, useState } from "react";
import { Pressable, View, type ScrollViewInstance } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { RefreshControl } from "../../components/ui/RefreshControl";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { SettingsScreen } from "../../features/settings/components/SettingsScreen";
import { UsageAccessCard } from "../../features/usage/UsageAccessCard";
import { useRefreshLimits } from "../../features/usage/UsageLimitsSection";
import {
  CostSection,
  ModelsSection,
  TotalsSection,
  UsageUpdating,
} from "../../features/usage/UsageSections";
import { buildChartDays, type UsageChartMetric } from "../../features/usage/usageChartData";
import { PROVIDER_LABEL, useProviderColors } from "../../features/usage/usageProviders";
import { useUsagePeriod } from "../../features/usage/useUsagePeriod";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { ND } from "../metrics";
import { NdIcon } from "../NdIcon";
import { NdRow, NdRowIcon, NdSectionTitle } from "../NdRow";
import { NdSheet } from "../NdSheet";
import { NdText } from "../NdText";
import { UsageBars } from "./UsageBars";
import { UsageLimits } from "./UsageLimits";
import { axisLabel, dayAndMonth, highestBar } from "./usage-view";

const PERIODS = [
  { days: 1, label: msg({ context: "usage period" })`24 hours` },
  { days: 7, label: msg({ context: "usage period" })`7 days` },
  { days: 30, label: msg({ context: "usage period" })`30 days` },
  { days: 90, label: msg({ context: "usage period" })`90 days` },
] as const;

const METRICS = [
  { id: "cost", label: msg({ context: "usage view tab" })`Cost` },
  { id: "tokens", label: msg({ context: "usage view tab" })`Tokens` },
] as const;

function PeriodSheet(props: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly days: number;
  readonly onDays: (days: number) => void;
  readonly metric: UsageChartMetric;
  readonly onMetric: (metric: UsageChartMetric) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const check = <NdIcon name="checkmark" size={ND.smallIcon} tintColorClassName="accent-nd-text" />;
  const choose = (change: () => void) => () => {
    change();
    props.onClose();
  };
  return (
    <NdSheet
      open={props.open}
      onClose={props.onClose}
      title={gt({ context: "usage period" })`Period`}
    >
      {PERIODS.map((period) => (
        <NdRow
          key={period.days}
          title={m(period.label)}
          selected={period.days === props.days}
          trailing={period.days === props.days ? check : undefined}
          onPress={choose(() => props.onDays(period.days))}
        />
      ))}
      <NdSectionTitle>{gt({ context: "what the usage figures count" })`Count in`}</NdSectionTitle>
      {METRICS.map((metric) => (
        <NdRow
          key={metric.id}
          title={m(metric.label)}
          selected={metric.id === props.metric}
          trailing={metric.id === props.metric ? check : undefined}
          onPress={choose(() => props.onMetric(metric.id))}
        />
      ))}
    </NdSheet>
  );
}

type Usage = ReturnType<typeof useUsagePeriod>;

/** The total, the bars and the share of each service: of the period, or of the day being read. */
function UsageFigures(props: { readonly usage: Usage; readonly metric: UsageChartMetric }) {
  const { usage, metric } = props;
  const { merged, chartDays, chartTotals, isPast24Hours, window } = usage;
  const gt = useGT();
  const locale = useFormattingLocale();
  const colors = useProviderColors();
  const [read, setRead] = useState<number | null>(null);
  const [chosen, setChosen] = useState<number | null>(null);
  const [shownDays, setShownDays] = useState(chartDays);
  // Another period has other days, so the one being read means nothing there.
  if (shownDays.length !== chartDays.length || shownDays[0] !== chartDays[0]) {
    setShownDays(chartDays);
    setRead(null);
    setChosen(null);
  }

  const amount = (value: number) =>
    metric === "cost" ? formatUsd(value, locale) : formatTokens(value, locale);
  const days = buildChartDays(chartDays, chartTotals, metric);
  const total = metric === "cost" ? merged.costUsd : merged.totalTokens;
  const dayLabel = (day: string) =>
    isPast24Hours
      ? axisLabel(day, { count: days.length, hourly: true }, locale, window.timeZone)
      : dayAndMonth(day, locale);
  const highest = highestBar(days);
  const selected = read ?? chosen;
  const day = selected === null ? undefined : days[selected];
  const dayTotals = day && chartTotals.find((totals) => totals.day === day.day);

  const shares: { provider: UsageProviderKind; costUsd: number; totalTokens: number }[] = day
    ? merged.providers.map(({ provider }) => ({
        provider,
        ...(dayTotals?.byProvider.get(provider) ?? { costUsd: 0, totalTokens: 0 }),
      }))
    : [...merged.providers];
  const valueOf = (share: (typeof shares)[number]) =>
    metric === "cost" ? share.costUsd : share.totalTokens;
  const whole = day ? day.total : total;
  const when = day
    ? isPast24Hours
      ? gt({ context: "usage at one hour of the day" })`at ${{ hour: dayLabel(day.day) }}`
      : gt({ context: "usage on one day" })`on ${{ day: dayLabel(day.day) }}`
    : isPast24Hours
      ? gt`Past 24 hours`
      : gt({
          context: "usage period",
        })`from ${{ since: dayAndMonth(window.sinceDay, locale) }} to ${{ until: dayAndMonth(window.untilDay, locale) }}`;
  const figure = amount(whole);

  return (
    <>
      <View
        accessible
        accessibilityLiveRegion="polite"
        style={{ paddingHorizontal: ND.gutter, paddingTop: 6, paddingBottom: 18 }}
      >
        <NdText
          size="figure"
          className="tabular-nums"
          maxFontSizeMultiplier={1.6}
          numberOfLines={1}
          adjustsFontSizeToFit
        >
          {figure}
        </NdText>
        <NdText size="secondary" className="text-nd-muted">
          {when}
        </NdText>
        {metric === "cost" ? (
          <NdText size="note" className="text-nd-faint">{gt`If billed at full API rates`}</NdText>
        ) : null}
      </View>
      {highest === null ? (
        <NdText
          className="text-nd-muted"
          style={{ paddingHorizontal: ND.gutter, paddingBottom: 14 }}
        >
          <T>No activity in this window.</T>
        </NdText>
      ) : (
        <UsageBars
          days={days}
          selected={selected}
          onRead={setRead}
          onChoose={setChosen}
          label={
            metric === "cost"
              ? gt`Cost over time, ${{ total: amount(total) }} in all, highest ${{ amount: amount(highest.total) }}, ${{ day: dayLabel(highest.day) }}`
              : gt`Tokens over time, ${{ total: amount(total) }} in all, highest ${{ amount: amount(highest.total) }}, ${{ day: dayLabel(highest.day) }}`
          }
          value={`${figure}, ${when}`}
          axisLabel={(value) =>
            axisLabel(value, { count: days.length, hourly: isPast24Hours }, locale, window.timeZone)
          }
        />
      )}
      {[...shares]
        // Hermes lacks toSorted. A day keeps the order of the period, so no row moves.
        .sort((a, b) => (day ? 0 : valueOf(b) - valueOf(a)))
        .map((share) => {
          const part = formatPercent(whole > 0 ? valueOf(share) / whole : 0, 0, locale);
          return (
            <NdRow
              key={share.provider}
              leading={
                <NdRowIcon>
                  <View
                    style={{
                      width: 12,
                      height: 12,
                      borderRadius: 4,
                      backgroundColor: colors[share.provider],
                    }}
                  />
                </NdRowIcon>
              }
              title={PROVIDER_LABEL[share.provider]}
              subtitle={
                metric === "cost"
                  ? gt`${{ share: part }}, ${{ tokens: formatTokens(share.totalTokens, locale) }} tokens`
                  : gt`${{ share: part }}, ${{ cost: formatUsd(share.costUsd, locale) }}`
              }
              trailing={amount(valueOf(share))}
            />
          );
        })}
    </>
  );
}

/** Why there is nothing to count yet, or null when there is. */
function useUnavailable(usage: Usage): readonly string[] | null {
  const gt = useGT();
  const { environments, selectedEnvironments, isPending, canReadDiagnostics } = usage;
  if (isPending) return [gt`Scanning provider transcripts…`];
  if (selectedEnvironments.length === 0) {
    return [
      environments.length === 0
        ? gt`Connect an environment to see usage.`
        : gt`Select an environment to see usage.`,
    ];
  }
  if (canReadDiagnostics) return null;
  return selectedEnvironments.map(
    ({ error, label }) => `${selectedEnvironments.length > 1 ? `${label}: ` : ""}${error ?? ""}`,
  );
}

/** Usage on a phone of the new design: the period, then the subscriptions, then every detail. */
export function UsagePage(props: { readonly tabParam: string | undefined }) {
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const usage = useUsagePeriod(true);
  const limits = useRefreshLimits(usage.selectedEnvironmentIds, useIsFocused());
  const [metric, setMetric] = useState<UsageChartMetric>("cost");
  const [periodOpen, setPeriodOpen] = useState(false);
  const scroll = useRef<ScrollViewInstance>(null);
  // A link to the limits lands on them, until the page is moved by hand.
  const seeksLimits = useRef(props.tabParam === "limits");
  const unavailable = useUnavailable(usage);
  const { merged, sourceMessages, accessPrompts, environmentMenu, progress } = usage;
  const period = PERIODS.find(({ days }) => days === usage.windowDays) ?? PERIODS[2];

  return (
    <SettingsScreen
      title={gt({ context: "screen title" })`Usage`}
      menus={environmentMenu ? [environmentMenu] : undefined}
      trailing={
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Period, ${{ period: m(period.label) }}`}
          onPress={() => setPeriodOpen(true)}
          className="items-center justify-center active:opacity-55"
          style={{ minHeight: ND.touch, minWidth: ND.touch, paddingHorizontal: 12 }}
        >
          <NdText
            size="secondary"
            className="text-nd-muted"
            maxFontSizeMultiplier={1.6}
            numberOfLines={1}
          >
            {m(period.label)}
          </NdText>
        </Pressable>
      }
    >
      <ScrollView
        ref={scroll}
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerStyle={{
          paddingTop: 8,
          paddingBottom: Math.max(insets.bottom, 18) + 18,
        }}
        onScrollBeginDrag={() => {
          seeksLimits.current = false;
        }}
        refreshControl={
          <RefreshControl
            refreshing={usage.refreshingUsage || limits.refreshing}
            onRefresh={() => {
              usage.refreshWindow();
              void limits.refresh();
            }}
          />
        }
      >
        {accessPrompts.length > 0 ? (
          <View style={{ paddingHorizontal: ND.gutter }}>
            <UsageAccessCard prompts={accessPrompts} />
          </View>
        ) : (
          <>
            {unavailable ? (
              <View style={{ paddingHorizontal: ND.gutter, paddingVertical: 6, gap: 6 }}>
                {unavailable.map((reason) => (
                  <NdText key={reason} className="text-nd-muted">
                    {reason}
                  </NdText>
                ))}
              </View>
            ) : (
              <UsageUpdating dimmed={progress.dimmed} label={progress.label}>
                <View>
                  <UsageFigures usage={usage} metric={metric} />
                </View>
              </UsageUpdating>
            )}
            <View
              onLayout={({ nativeEvent }) => {
                if (seeksLimits.current) {
                  scroll.current?.scrollTo({ y: nativeEvent.layout.y, animated: false });
                }
              }}
            >
              <UsageLimits
                now={limits.now}
                failedLabels={limits.failedLabels}
                selectedEnvironmentIds={usage.selectedEnvironmentIds}
              />
            </View>
            {unavailable ? null : (
              <View style={{ paddingHorizontal: ND.gutter, paddingTop: 22, gap: 22 }}>
                <TotalsSection merged={merged} isPast24Hours={usage.isPast24Hours} columns={2} />
                <CostSection merged={merged} wide={false} />
                <ModelsSection merged={merged} metric={metric} columns={1} />
                {merged.duplicateSources.length > 0 ? (
                  <NdText size="secondary" className="text-nd-muted">
                    <T>
                      Counted once across environments sharing a transcript directory:{" "}
                      <Var>{merged.duplicateSources.join(", ")}</Var>
                    </T>
                  </NdText>
                ) : null}
                {sourceMessages.map((message) => (
                  <NdText key={message} size="secondary" className="text-nd-muted">
                    {message}
                  </NdText>
                ))}
              </View>
            )}
          </>
        )}
      </ScrollView>
      <PeriodSheet
        open={periodOpen}
        onClose={() => setPeriodOpen(false)}
        days={usage.windowDays}
        onDays={usage.selectWindow}
        metric={metric}
        onMetric={setMetric}
      />
    </SettingsScreen>
  );
}
