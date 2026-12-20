import { useAtomValue } from "@effect/atom-react";
import { type EnvironmentId, resolveEnvironmentMachineKind } from "@yunoo/contracts";
import { part, plural, useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { BotFace } from "../../components/BotFace";
import { EnvironmentMachineSymbol } from "../../components/EnvironmentMachineSymbol";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { cn } from "../../lib/cn";
import type { DirectoryBot } from "../../state/bot-directory.logic";
import { serverEnvironment } from "../../state/server";
import { botFaceIsStale, botLine, formatBotTime } from "./bots-list.logic";

const ROW_FACE_SIZE = 40;
const FEATURED_FACE_SIZE = 64;

/** The machine a bot runs on, shown only once several environments are connected. */
export function EnvironmentBadge(props: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
}) {
  const serverConfig = useAtomValue(serverEnvironment.configValueAtom(props.environmentId));
  return (
    <View className="shrink flex-row items-center gap-1.5 self-center rounded-lg bg-subtle px-2 py-0.5">
      <EnvironmentMachineSymbol
        kind={resolveEnvironmentMachineKind(serverConfig)}
        size={13}
        tintColorClassName="accent-foreground-muted"
      />
      <Text className="shrink text-sm text-foreground-muted" numberOfLines={1}>
        {props.label}
      </Text>
    </View>
  );
}

const STATUS_CONTEXT = { context: "a bot's status, leads its last message" } as const;

function useBotLead(entry: DirectoryBot) {
  const gt = useGT();
  switch (botLine(entry)) {
    case "working":
      return { text: gt(STATUS_CONTEXT)`Working`, className: "text-adaptive-emerald-600-400" };
    case "waiting":
      return { text: gt(STATUS_CONTEXT)`Your turn`, className: "text-warning-foreground" };
    case "error":
      return { text: gt(STATUS_CONTEXT)`Error`, className: "text-danger-foreground" };
    case "offline":
      return { text: gt(STATUS_CONTEXT)`Offline`, className: "text-foreground-muted" };
    case "rest":
      return null;
  }
}

/** What follows the state: the last message, or the bot's role when asked and there is nothing else. */
function botLineMessage(entry: DirectoryBot, lead: object | null, roleFallback: boolean) {
  const written = entry.latestMessage?.text.trim().replace(/\s+/g, " ") ?? "";
  return written || (lead === null && roleFallback ? entry.bot.role.trim() : "");
}

function StatusLine(props: {
  readonly entry: DirectoryBot;
  /** Said when there is no state and no message: the bot's role. */
  readonly roleFallback?: boolean;
}) {
  const lead = useBotLead(props.entry);
  const message = botLineMessage(props.entry, lead, props.roleFallback === true);
  return (
    <Text numberOfLines={1} className="text-[15px] text-foreground-muted">
      {lead ? <Text className={lead.className}>{lead.text}</Text> : null}
      {lead && message ? " · " : null}
      {message}
    </Text>
  );
}

function useBotTimeText(entry: DirectoryBot, now: number) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const at = entry.latestMessage?.at ?? entry.activityAt;
  return at === null
    ? null
    : formatBotTime({
        at,
        now,
        locale,
        yesterday: gt({ context: "the day before today, in a list" })`Yesterday`,
      });
}

function BotTime(props: { readonly entry: DirectoryBot; readonly now: number }) {
  const text = useBotTimeText(props.entry, props.now);
  if (text === null) return null;
  return (
    <Text
      className={cn(
        "text-[15px] tabular-nums",
        props.entry.unread ? "text-primary-text" : "text-foreground-muted",
      )}
    >
      {text}
    </Text>
  );
}

/** What a screen reader says of a row: the visible parts, then what the colours and dots mean. */
function useBotRowLabel(input: {
  readonly entry: DirectoryBot;
  readonly now: number;
  readonly showEnvironment: boolean;
  readonly canOpen: boolean;
  readonly roleFallback: boolean;
  /** Said right after the name. */
  readonly description?: string;
}) {
  const gt = useGT();
  const { entry } = input;
  const lead = useBotLead(entry);
  const time = useBotTimeText(entry, input.now);
  const decisions = entry.waiting?.count ?? 0;
  const parts = [
    entry.bot.name,
    input.description ?? "",
    input.showEnvironment ? entry.environmentLabel : "",
    lead?.text ?? "",
    botLineMessage(entry, lead, input.roleFallback),
    time ?? "",
    entry.unread ? gt({ context: "a bot's last message was not read" })`Unread` : "",
    decisions > 0
      ? gt`${plural(
          { count: decisions },
          {
            one: part`${{ count: decisions }} decision waiting`,
            other: part`${{ count: decisions }} decisions waiting`,
          },
        )}`
      : "",
    input.canOpen ? "" : gt`No task to open yet`,
  ];
  return parts.filter((text) => text !== "").join(", ");
}

function Marker(props: { readonly entry: DirectoryBot }) {
  const gt = useGT();
  const { waiting, unread } = props.entry;
  if (waiting !== null) {
    return (
      <View
        accessibilityLabel={gt`${plural(
          { count: waiting.count },
          {
            one: part`${{ count: waiting.count }} decision waiting`,
            other: part`${{ count: waiting.count }} decisions waiting`,
          },
        )}`}
        className="h-6 min-w-6 items-center justify-center rounded-full bg-amber-400 px-1.5"
      >
        <Text className="text-sm font-yunoo-bold text-black">{waiting.count}</Text>
      </View>
    );
  }
  return unread ? <View className="size-3 rounded-full bg-primary" /> : null;
}

/** One bot of a group, a contact in a messenger. */
export function BotRow(props: {
  readonly entry: DirectoryBot;
  readonly showEnvironment: boolean;
  readonly visible: boolean;
  readonly now: number;
  /** Null while the bot has no task to open: the row then shows no press feedback. */
  readonly onPress: (() => void) | null;
}) {
  const { entry } = props;
  const stale = botFaceIsStale(entry);
  const label = useBotRowLabel({
    entry,
    now: props.now,
    showEnvironment: props.showEnvironment,
    canOpen: props.onPress !== null,
    roleFallback: true,
  });
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: props.onPress === null }}
      disabled={props.onPress === null}
      className={cn(
        "flex-row items-center gap-3 px-5 py-2.5",
        props.onPress !== null && "active:opacity-70",
        entry.offline && "opacity-55",
      )}
      onPress={props.onPress ?? undefined}
    >
      <View className={cn(stale && "opacity-50")}>
        <BotFace
          environmentId={entry.environmentId}
          bot={entry.bot}
          mood={entry.mood}
          size={ROW_FACE_SIZE}
          still={stale}
          visible={props.visible}
        />
      </View>
      <View className="min-w-0 flex-1 gap-0.5">
        <View className="flex-row items-center gap-2">
          <Text numberOfLines={1} className="shrink text-lg font-yunoo-bold text-foreground">
            {entry.bot.name}
          </Text>
          {props.showEnvironment ? (
            <EnvironmentBadge environmentId={entry.environmentId} label={entry.environmentLabel} />
          ) : null}
        </View>
        <StatusLine entry={entry} roleFallback />
      </View>
      <View className="items-end gap-1.5 self-stretch justify-between py-0.5">
        <BotTime entry={entry} now={props.now} />
        <Marker entry={entry} />
      </View>
    </Pressable>
  );
}

/** The first bot of the order, large, above the groups. */
export function FeaturedBotCard(props: {
  readonly entry: DirectoryBot;
  readonly visible: boolean;
  readonly now: number;
  /** Null while the bot has no task to open: the card then shows no press feedback. */
  readonly onPress: (() => void) | null;
}) {
  const gt = useGT();
  const { entry } = props;
  const stale = botFaceIsStale(entry);
  const role = entry.bot.role.trim();
  const label = useBotRowLabel({
    entry,
    now: props.now,
    showEnvironment: false,
    canOpen: props.onPress !== null,
    roleFallback: false,
    description: role ? gt`Main bot, ${{ role }}` : gt`Main bot`,
  });
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: props.onPress === null }}
      disabled={props.onPress === null}
      className={cn(
        "mx-4 mb-4 flex-row items-center gap-4 rounded-3xl bg-subtle p-4",
        props.onPress !== null && "active:opacity-70",
        entry.offline && "opacity-55",
      )}
      onPress={props.onPress ?? undefined}
    >
      <View className={cn(stale && "opacity-50")}>
        <BotFace
          environmentId={entry.environmentId}
          bot={entry.bot}
          mood={entry.mood}
          size={FEATURED_FACE_SIZE}
          still={stale}
          visible={props.visible}
        />
      </View>
      <View className="min-w-0 flex-1 gap-0.5">
        <Text numberOfLines={1} className="text-xl font-yunoo-bold text-foreground">
          {entry.bot.name}
        </Text>
        <Text numberOfLines={1} className="text-base text-foreground-muted">
          {role ? gt`Main bot · ${{ role }}` : gt`Main bot`}
        </Text>
        <StatusLine entry={entry} />
      </View>
      <SymbolView
        name="chevron.right"
        size={16}
        tintColorClassName="accent-foreground-muted"
        type="monochrome"
      />
    </Pressable>
  );
}

/** A group's heading: its name and a chevron; folded, it counts its bots. */
export function BotGroupHeader(props: {
  readonly name: string;
  readonly count: number;
  readonly collapsed: boolean;
  readonly environmentId: EnvironmentId | null;
  readonly environmentLabel: string | null;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const title = props.collapsed
    ? gt`${{ name: props.name }} · ${plural(
        { count: props.count },
        {
          one: part`${{ count: props.count }} bot`,
          other: part`${{ count: props.count }} bots`,
        },
      )}`
    : props.name;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: !props.collapsed }}
      accessibilityLabel={title}
      className="flex-row items-center gap-2 px-5 pb-1 pt-4 active:opacity-70"
      onPress={props.onPress}
    >
      <Text numberOfLines={1} className="shrink text-base text-foreground-muted">
        {title}
      </Text>
      {props.environmentId !== null && props.environmentLabel !== null ? (
        <EnvironmentBadge environmentId={props.environmentId} label={props.environmentLabel} />
      ) : null}
      <SymbolView
        name={props.collapsed ? "chevron.right" : "chevron.down"}
        size={13}
        tintColorClassName="accent-foreground-muted"
        type="monochrome"
      />
    </Pressable>
  );
}
