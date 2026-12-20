import { useAtomMount, useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { type EnvironmentId, resolveEnvironmentMachineKind } from "@yunoo/contracts";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  ENVIRONMENT_MACHINE_KIND_LABELS,
  EnvironmentMachineSymbol,
} from "../../components/EnvironmentMachineSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { AppBar } from "../../components/ui/AppBar";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Button } from "../../components/ui/Button";
import { useDeadlinePassed, useNowMinuteMs } from "../../lib/clock";
import { cn } from "../../lib/cn";
import { relativeTime } from "../../lib/time";
import { directoryBots } from "../../state/bot-directory.logic";
import { useBotDirectory } from "../../state/bot-directory";
import { useEnvironmentScope } from "../../state/environment-scope";
import { environmentConnectionTracksAtom } from "../../state/environment-unreachable";
import { serverEnvironment } from "../../state/server";
import { ConnectionStatusDot } from "../connection/ConnectionStatusDot";
import { environmentStatusText } from "../connection/environmentStatusText";
import { useRetryEnvironment } from "../connection/useRetryEnvironment";
import type { homeListFilterEnvironments } from "../home/home-list-filter-menu";
import { environmentRowStatus } from "./environment-scope.logic";

type ScopeEnvironment = ReturnType<typeof homeListFilterEnvironments>[number];

const RETRY_FEEDBACK_MS = 8_000;

function EnvironmentRow(props: {
  readonly environment: ScopeEnvironment;
  readonly selected: boolean;
  readonly bots: number;
  readonly unreachableSince: number | null;
  readonly nowMs: number;
  readonly onSelect: () => void;
  readonly onRetry: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environment } = props;
  const serverConfig = useAtomValue(serverEnvironment.configValueAtom(environment.environmentId));
  const kind = resolveEnvironmentMachineKind(serverConfig);
  const [retriedAt, setRetriedAt] = useState<number | null>(null);
  const feedbackOver = useDeadlinePassed(retriedAt === null ? null : retriedAt + RETRY_FEEDBACK_MS);
  const status = environmentRowStatus(
    environment.connectionState,
    retriedAt !== null && !feedbackOver,
  );
  const machine = m(ENVIRONMENT_MACHINE_KIND_LABELS[kind]);
  const unreachable = status === "unreachable";
  const statusText =
    status === "connected"
      ? props.bots > 0
        ? gt`Connected · ${{ machine }} · ${plural(
            { count: props.bots },
            {
              one: part`${{ count: props.bots }} bot`,
              other: part`${{ count: props.bots }} bots`,
            },
          )}`
        : gt`Connected · ${{ machine }}`
      : status === "connecting"
        ? gt`Connecting…`
        : status === "unsupported"
          ? environmentStatusText({ phase: "unsupported", error: null, traceId: null }, m)
          : props.unreachableSince === null
            ? gt`Unreachable`
            : gt`Unreachable for ${{
                elapsed: relativeTime(
                  new Date(props.unreachableSince).toISOString(),
                  props.nowMs,
                  m,
                ),
              }}`;

  return (
    <View className="flex-row items-center gap-3">
      <Pressable
        accessibilityRole="radio"
        accessibilityState={{ checked: props.selected }}
        accessibilityLabel={environment.label}
        accessibilityHint={statusText}
        className="min-w-0 flex-1 flex-row items-center gap-3 rounded-2xl p-2 active:opacity-70"
        onPress={props.onSelect}
      >
        <View className="size-10 items-center justify-center rounded-xl bg-subtle">
          <EnvironmentMachineSymbol kind={kind} size={20} tintColorClassName="accent-foreground" />
        </View>
        <View className="min-w-0 flex-1 gap-0.5">
          <Text className="text-lg font-yunoo-semibold text-foreground" numberOfLines={1}>
            {environment.label}
          </Text>
          <View className="flex-row items-center gap-1.5">
            <ConnectionStatusDot
              state={
                status === "connecting"
                  ? "connecting"
                  : unreachable
                    ? "error"
                    : environment.connectionState
              }
              pulse={status === "connecting"}
              size={8}
            />
            <Text
              className={cn(
                "min-w-0 shrink text-base",
                unreachable ? "text-danger-foreground" : "text-foreground-muted",
              )}
              numberOfLines={1}
            >
              {statusText}
            </Text>
          </View>
        </View>
        {props.selected ? (
          <SymbolView
            name="checkmark"
            size={18}
            tintColorClassName="accent-primary-text"
            type="monochrome"
            weight="semibold"
          />
        ) : null}
      </Pressable>
      {unreachable ? (
        <Button
          label={gt`Retry`}
          size="compact"
          onPress={() => {
            setRetriedAt(Date.now());
            props.onRetry();
          }}
        />
      ) : null}
    </View>
  );
}

/** The Environments sheet of the Bots tab: pick one, see which machines answer, retry, add. */
export function EnvironmentScopeSheet() {
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  useAtomMount(environmentConnectionTracksAtom);
  const tracks = useAtomValue(environmentConnectionTracksAtom);
  const nowMs = useNowMinuteMs();
  const retry = useRetryEnvironment();
  const { environments, environmentId, select } = useEnvironmentScope();
  const bots = directoryBots(useBotDirectory(null));
  const choose = (next: EnvironmentId | null) => {
    select(next);
    navigation.goBack();
  };

  return (
    <View collapsable={false} className="flex-1 bg-sheet">
      <AppBar
        title={gt`Environments`}
        hideBottomBorder
        onClose={() => navigation.goBack()}
        closeAccessibilityLabel={gt`Close environments`}
      />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        contentContainerClassName="gap-2 px-4 pt-3"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) + 16 }}
      >
        <Pressable
          accessibilityRole="radio"
          accessibilityState={{ checked: environmentId === null }}
          className={cn(
            "flex-row items-center gap-3 rounded-2xl p-3 active:opacity-70",
            environmentId === null && "bg-subtle",
          )}
          onPress={() => choose(null)}
        >
          <SymbolView
            name="square.grid.2x2"
            size={22}
            tintColorClassName="accent-primary-text"
            type="monochrome"
          />
          <Text className="min-w-0 flex-1 text-lg font-yunoo-semibold text-foreground">
            {gt`All environments`}
          </Text>
          {environmentId === null ? (
            <SymbolView
              name="checkmark"
              size={18}
              tintColorClassName="accent-primary-text"
              type="monochrome"
              weight="semibold"
            />
          ) : null}
        </Pressable>
        {environments.map((environment) => {
          const track = tracks.get(environment.environmentId);
          return (
            <EnvironmentRow
              key={environment.environmentId}
              environment={environment}
              selected={environment.environmentId === environmentId}
              bots={bots.filter((bot) => bot.environmentId === environment.environmentId).length}
              unreachableSince={track !== undefined && !track.connected ? track.since : null}
              nowMs={nowMs}
              onSelect={() => choose(environment.environmentId)}
              onRetry={() => void retry(environment.environmentId)}
            />
          );
        })}
        <View className="mt-4 gap-4">
          <Button
            label={gt`Add environment`}
            icon="qrcode.viewfinder"
            tone="primary"
            fullWidth
            onPress={() => navigation.navigate("ConnectionsNew")}
          />
          <Text className="px-4 text-center text-base text-foreground-muted">
            {gt`All of them go through Tailscale. You only choose an environment when you create a chat or a bot.`}
          </Text>
        </View>
      </ScrollView>
    </View>
  );
}
