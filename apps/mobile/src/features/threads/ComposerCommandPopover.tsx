import {
  resolveProviderSkillSourceKind,
  type ProviderSkillSourceKind,
} from "@yunoo/client-runtime/providerSkills";
import type {
  EnvironmentId,
  EnvironmentMachineKind,
  LinearIssueMatch,
  PullRequestContextMetadata,
  ScopedThreadRef,
  ServerProviderSkill,
  ServerProviderSlashCommand,
} from "@yunoo/contracts";
import type { ComposerTriggerKind } from "@yunoo/shared/composerTrigger";
import { formatProviderSkillDisplayName } from "@yunoo/shared/inlineSkills";
import { msg, useMessages } from "gt-react-native";
import { Fragment, memo, useRef } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
  type ViewStyle,
} from "react-native";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ENVIRONMENT_MACHINE_SYMBOLS } from "../../components/EnvironmentMachineSymbol";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { PierreEntryIcon } from "../../components/PierreEntryIcon";
import { ProviderIcon } from "../../components/ProviderIcon";
import type { MessageResolver } from "../../i18n/messages";
import { cn } from "../../lib/cn";
import type { ModelOption } from "../../lib/modelOptions";
import { LinearLogo, LinearStatusMark } from "../links/LinearMarks";
import { pullRequestStatus } from "../pull-requests/pullRequestStatus";

export type ComposerCommandItem =
  | {
      readonly id: string;
      readonly type: "linear-issue";
      readonly issue: LinearIssueMatch;
      readonly label: string;
      readonly description: string;
    }
  | {
      readonly id: string;
      readonly type: "pull-request";
      readonly pullRequest: PullRequestContextMetadata;
      readonly label: string;
      readonly description: string;
    }
  | {
      readonly id: string;
      readonly type: "path";
      readonly path: string;
      readonly kind: "file" | "directory";
      readonly label: string;
      readonly description: string;
    }
  | {
      readonly id: string;
      readonly type: "thread";
      readonly thread: ScopedThreadRef;
      readonly label: string;
      readonly description: string;
    }
  | {
      readonly id: string;
      readonly type: "environment";
      readonly environmentId: EnvironmentId;
      readonly machine: EnvironmentMachineKind;
      readonly label: string;
      readonly description: string;
    }
  | {
      readonly id: string;
      readonly type: "slash-command";
      readonly command: string;
      readonly label: string;
      readonly description: string;
    }
  | {
      readonly id: string;
      readonly type: "provider-slash-command";
      readonly command: ServerProviderSlashCommand;
      readonly label: string;
      readonly description: string;
    }
  | {
      readonly id: string;
      readonly type: "skill";
      readonly skill: ServerProviderSkill;
      readonly label: string;
      readonly description: string;
    }
  | {
      readonly id: string;
      readonly type: "model";
      readonly option: ModelOption;
      readonly label: string;
      readonly description: string;
    };

interface ComposerCommandPopoverProps {
  readonly items: ReadonlyArray<ComposerCommandItem>;
  readonly triggerKind: ComposerTriggerKind | null;
  readonly isLoading: boolean;
  readonly error?: string | null;
  /** The Linear issues of the "#" list, which can come after the rest. */
  readonly linear?: {
    readonly readingAt: "start" | "end" | null;
    /** A late answer has just moved the rows. */
    readonly hasJustLanded: boolean;
  };
  readonly onSelect: (item: ComposerCommandItem) => void;
}

function PopoverSurface(props: { readonly children: React.ReactNode; readonly style?: ViewStyle }) {
  const baseStyle: ViewStyle = {
    borderRadius: 16,
    overflow: "hidden",
    ...props.style,
  };

  return (
    <GlassSurface
      glassEffectStyle="clear"
      tintColorClassName="accent-glass-surface"
      style={baseStyle}
    >
      {props.children}
    </GlassSurface>
  );
}

const SKILL_SOURCE_SYMBOL_BY_KIND: Record<ProviderSkillSourceKind, AppSymbolName> = {
  app: "blocks",
  repo: "folder",
  project: "folder",
  personal: "person",
  system: "gearshape",
  other: "cube",
};

function itemIcon(item: ComposerCommandItem): AppSymbolName | null {
  switch (item.type) {
    case "linear-issue":
      return null;
    case "pull-request":
      return pullRequestStatus(item.pullRequest).icon;
    case "slash-command":
    case "provider-slash-command":
      return "terminal";
    case "skill":
      return SKILL_SOURCE_SYMBOL_BY_KIND[resolveProviderSkillSourceKind(item.skill)];
    case "path":
    case "model":
      return null;
    case "thread":
      return "bubble.left.and.bubble.right";
    case "environment":
      return ENVIRONMENT_MACHINE_SYMBOLS[item.machine];
  }
}

function groupLabel(
  triggerKind: ComposerTriggerKind | null,
  items: ReadonlyArray<ComposerCommandItem>,
  resolve: MessageResolver,
): string | null {
  switch (triggerKind) {
    case "pull-request":
      return resolve(msg("Pull requests"));
    case "slash-command":
      return resolve(msg("Commands"));
    case "skill":
      return resolve(msg("Skills"));
    case "path":
      return items.every((item) => item.type === "path")
        ? resolve(msg("Files"))
        : resolve(msg("Mentions"));
    default:
      return null;
  }
}

function emptyText(
  triggerKind: ComposerTriggerKind | null,
  isLoading: boolean,
  resolve: MessageResolver,
): string {
  if (isLoading) {
    return triggerKind === "path" ? resolve(msg("Searching files…")) : resolve(msg("Loading…"));
  }
  switch (triggerKind) {
    case "pull-request":
      return resolve(msg("No matching pull requests."));
    case "path":
      return resolve(msg("No matching mentions."));
    case "skill":
      return resolve(msg("No skills found."));
    case "slash-command":
      return resolve(msg("No matching commands."));
    default:
      return resolve(msg("No results."));
  }
}

const CommandRow = memo(function CommandRow(props: {
  readonly item: ComposerCommandItem;
  readonly onPress: () => void;
  readonly isLast: boolean;
  readonly isSlashSkill: boolean;
}) {
  const iconName = itemIcon(props.item);

  return (
    <Pressable
      accessibilityRole="button"
      onPress={props.onPress}
      className="flex-row items-center gap-2.5 border-border px-3.5 py-2.5 active:opacity-60"
      style={{ borderBottomWidth: props.isLast ? 0 : StyleSheet.hairlineWidth }}
    >
      {props.item.type === "path" ? (
        <PierreEntryIcon path={props.item.path} kind={props.item.kind} size={16} />
      ) : props.item.type === "model" ? (
        <ProviderIcon
          iconUrl={props.item.option.providerIconUrl}
          provider={props.item.option.providerDriver}
          size={16}
        />
      ) : iconName ? (
        <SymbolView name={iconName} size={14} tintColorClassName="accent-icon-subtle" />
      ) : null}
      <Text
        className={cn(
          "shrink-0 text-base font-yunoo-medium text-foreground",
          props.item.type === "thread" && "max-w-[45%]",
        )}
        numberOfLines={1}
      >
        {props.isSlashSkill && props.item.type === "skill" ? (
          <>
            <Text className="text-foreground-muted">skill:</Text>
            {formatProviderSkillDisplayName(props.item.skill)}
          </>
        ) : (
          props.item.label
        )}
      </Text>
      {props.item.description ? (
        <Text className="min-w-0 flex-1 text-xs text-foreground-muted" numberOfLines={1}>
          {props.item.description}
        </Text>
      ) : null}
    </Pressable>
  );
});

type NumberedItem = Extract<ComposerCommandItem, { type: "linear-issue" | "pull-request" }>;

const isNumbered = (item: ComposerCommandItem): item is NumberedItem =>
  item.type === "linear-issue" || item.type === "pull-request";

/** A row found by its number and told by its title. */
const NumberedRow = memo(function NumberedRow(props: {
  readonly item: NumberedItem;
  readonly onPressIn: () => void;
  readonly onPress: () => void;
}) {
  const { item } = props;
  const m = useMessages();
  const hasLargeText = useWindowDimensions().fontScale > 1.3;
  const pullRequest = item.type === "pull-request" ? pullRequestStatus(item.pullRequest, m) : null;
  const status = item.type === "linear-issue" ? item.issue.status : null;
  const state = pullRequest?.label ?? status?.name;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[item.label, item.description, state].filter(Boolean).join(", ")}
      onPressIn={props.onPressIn}
      onPress={props.onPress}
      className="mx-1.5 min-h-[44px] flex-row items-center gap-2 rounded-lg px-2 py-1.5 active:bg-subtle"
    >
      {pullRequest ? (
        <SymbolView name={pullRequest.icon} size={16} tintColorClassName={pullRequest.tint} />
      ) : (
        <LinearLogo />
      )}
      <Text
        className="max-w-[45%] min-w-[50px] shrink-0 text-base text-foreground-muted"
        numberOfLines={1}
      >
        {item.label}
      </Text>
      <Text
        className="min-w-0 flex-1 text-base text-foreground"
        numberOfLines={hasLargeText ? 2 : 1}
      >
        {item.description}
      </Text>
      {status ? <LinearStatusMark status={status} /> : null}
    </Pressable>
  );
});

function GroupLine(props: { readonly text: string; readonly isHeading?: boolean }) {
  return (
    <Text
      {...(props.isHeading ? { accessibilityRole: "header" } : {})}
      className="px-3.5 pt-2.5 pb-1 text-xs text-foreground-muted"
    >
      {props.text}
    </Text>
  );
}

/** What "#" finds: Linear issues and pull requests, each under its name. */
function NumberedList(
  props: Pick<ComposerCommandPopoverProps, "linear" | "onSelect"> & {
    readonly items: ReadonlyArray<NumberedItem>;
  },
) {
  const m = useMessages();
  const { height } = useWindowDimensions();
  const startedOnMovingRow = useRef(false);
  const readingAt = props.linear?.readingAt ?? null;
  const reading = <GroupLine text={m(msg("Loading Linear issues"))} />;

  return (
    <ScrollView
      style={{ maxHeight: Math.min(250, height * 0.3) }}
      contentContainerClassName="pb-1.5"
      keyboardShouldPersistTaps="always"
      showsVerticalScrollIndicator={false}
    >
      {readingAt === "start" ? reading : null}
      {props.items.map((item, index) => (
        <Fragment key={item.id}>
          {item.type === props.items[index - 1]?.type ? null : (
            <GroupLine
              isHeading
              text={m(item.type === "linear-issue" ? msg("Linear issues") : msg("Pull requests"))}
            />
          )}
          <NumberedRow
            item={item}
            onPressIn={() => {
              startedOnMovingRow.current = props.linear?.hasJustLanded === true;
            }}
            onPress={() => {
              const isAimed = !startedOnMovingRow.current;
              startedOnMovingRow.current = false;
              if (isAimed) props.onSelect(item);
            }}
          />
        </Fragment>
      ))}
      {readingAt === "end" ? reading : null}
    </ScrollView>
  );
}

export const ComposerCommandPopover = memo(function ComposerCommandPopover(
  props: ComposerCommandPopoverProps,
) {
  const m = useMessages();
  const label = groupLabel(props.triggerKind, props.items, m);
  const numbered = props.items.filter(isNumbered);

  if (numbered.length > 0 || props.linear?.readingAt != null) {
    return (
      <PopoverSurface>
        <NumberedList items={numbered} linear={props.linear} onSelect={props.onSelect} />
      </PopoverSurface>
    );
  }

  return (
    <PopoverSurface>
      {label ? (
        <View className="px-3.5 pt-2.5 pb-1">
          <Text className="text-3xs font-yunoo-bold tracking-[0.8px] uppercase text-foreground-muted">
            {label}
          </Text>
        </View>
      ) : null}
      {props.items.length > 0 ? (
        <ScrollView
          className="max-h-[180px]"
          keyboardShouldPersistTaps="always"
          showsVerticalScrollIndicator={false}
        >
          {props.items.map((item, index) => (
            <CommandRow
              key={item.id}
              item={item}
              onPress={() => props.onSelect(item)}
              isLast={index === props.items.length - 1}
              isSlashSkill={props.triggerKind === "slash-command" && item.type === "skill"}
            />
          ))}
        </ScrollView>
      ) : (
        <View className="px-3.5 py-2.5">
          <Text className="text-xs text-foreground-tertiary">
            {props.error ?? emptyText(props.triggerKind, props.isLoading, m)}
          </Text>
        </View>
      )}
    </PopoverSurface>
  );
});
