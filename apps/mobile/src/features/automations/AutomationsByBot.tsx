import IconBolt from "@tabler/icons-react-native/IconBolt";
import IconRobot from "@tabler/icons-react-native/IconRobot";
import IconRobotOff from "@tabler/icons-react-native/IconRobotOff";
import type { EnvironmentAutomation } from "@yunoo/client-runtime/state/automations";
import {
  automationBots,
  type AutomationCall,
  automationCall,
  type AutomationsByBot as ByBot,
  type AutomationSection,
  callsOnce,
  codeWorkflowCalls,
  findBot,
  nameUnderBot,
} from "@yunoo/client-runtime/state/automations-by-bot";
import { threadDotLabel } from "@yunoo/client-runtime/state/thread-dot";
import type { CodeWorkflow } from "@yunoo/client-runtime/workflows";
import type { EnvironmentId } from "@yunoo/contracts";
import { part, plural, useGT, useLocale, useMessages } from "gt-react-native";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { useResolveClassNames } from "uniwind";

import { BotFace } from "../../components/BotFace";
import { ThreadDot } from "../../components/ThreadDot";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { useAutomationWaits } from "../../state/automations";
import { useKnownBots } from "../../state/bot-directory";
import { useCollapsedKeys } from "../../state/collapsed-keys";
import { useLinkedMachine } from "../../state/peerLinks";
import { useTitleLine } from "../bots/ThreadGestureRow";
import { useBotName } from "./automationLine";

/** What the row of an automation says differently under the heading of its bot. */
export interface UnderHeading {
  /** Its name, without the bot's in front. */
  readonly name: string;
  /** The other bots it wakes, in words. */
  readonly others: string | null;
}

/** Where a bot lives when that is not the machine its automations run on. */
function useHomeText(from: EnvironmentId, home: EnvironmentId): string | null {
  const gt = useGT();
  const { name: machine, trouble } = useLinkedMachine(from, home);
  if (from === home) return null;
  switch (trouble) {
    case "unlinked":
      return machine === null ? gt`Its machine is not linked` : gt`${{ machine }} is not linked`;
    case "off":
      return machine === null ? gt`Its machine is off` : gt`${{ machine }} is off`;
    case null:
      return machine === null ? gt`On another machine` : gt`on ${{ machine }}`;
  }
}

function SectionFace(props: { readonly section: AutomationSection }) {
  const { section } = props;
  const { color } = useResolveClassNames("text-foreground-muted");
  if (section.kind === "bot" && section.found.state === "known") {
    const { bot, environmentId } = section.found;
    return <BotFace environmentId={environmentId} bot={bot} mood="idle" size={28} />;
  }
  const Icon =
    section.kind === "bot" ? IconRobot : section.kind === "deleted" ? IconRobotOff : IconBolt;
  return <Icon size={22} color={color} />;
}

function SectionHeading(props: {
  /** The machine the automations run on. */
  readonly environmentId: EnvironmentId;
  readonly section: AutomationSection;
  readonly count: number;
  /** What calls for the owner behind it; nothing while it is open. */
  readonly calls: ReadonlyArray<AutomationCall>;
  readonly isOpen: boolean;
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { dotSize, largeText } = useTitleLine();
  const nameOf = useBotName();
  const { calls, count, environmentId, isOpen, section } = props;
  const home = useHomeText(
    environmentId,
    section.kind === "bot" ? section.found.environmentId : environmentId,
  );
  const name =
    section.kind === "bot"
      ? nameOf(section.found)
      : section.kind === "deleted"
        ? gt`Deleted bot`
        : gt({ context: "heading of the automations that wake no bot" })`No bot`;
  const dots = calls.map((dot) => ({ dot, detail: null, connection: null }));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: isOpen }}
      accessibilityLabel={[
        name,
        ...(home === null ? [] : [home]),
        ...dots.map((dot) => threadDotLabel(dot, m)),
        gt`${plural(
          { count },
          {
            one: part`${{ count }} automation`,
            other: part`${{ count }} automations`,
          },
        )}`,
      ].join(", ")}
      onPress={props.onToggle}
      className="min-h-[44px] flex-row items-center gap-3 px-5 pb-1.5 pt-4 active:opacity-70"
    >
      <View className="size-6 items-center justify-center">
        <SectionFace section={section} />
      </View>
      <View className={cn("min-w-0 flex-1", largeText ? "gap-1" : "flex-row items-center gap-3")}>
        <View className={cn("flex-row items-center gap-2", !largeText && "min-w-0 flex-1")}>
          <Text
            numberOfLines={largeText ? 2 : 1}
            className="shrink font-yunoo-bold text-base text-foreground"
          >
            {name}
          </Text>
          {home === null ? null : (
            <Text
              numberOfLines={largeText ? 2 : 1}
              textRole="footnote"
              className="shrink text-foreground-muted"
            >
              {home}
            </Text>
          )}
          <SymbolView
            name={isOpen ? "chevron.down" : "chevron.right"}
            size={13}
            tintColorClassName="accent-foreground-muted"
            type="monochrome"
          />
        </View>
        <View className="flex-row items-center gap-2.5">
          {dots.map((dot) => (
            <ThreadDot key={dot.dot} state={dot} size={dotSize} />
          ))}
          <Text className="text-[15px] tabular-nums text-foreground-muted">{String(count)}</Text>
        </View>
      </View>
    </Pressable>
  );
}

/** The automations of a machine under the bot that does them; those with none, and the code, last. */
export function AutomationsByBot(props: {
  readonly environmentId: EnvironmentId;
  readonly list: ByBot;
  /** The workflows written in code that are shown, and their rows with what is said of the files. */
  readonly code: ReadonlyArray<CodeWorkflow>;
  readonly codeRows: ReactNode;
  /** Its workflow files wait for a person to allow them. */
  readonly hasFilesToAllow: boolean;
  readonly renderRow: (entry: EnvironmentAutomation, under?: UnderHeading) => ReactNode;
}) {
  const gt = useGT();
  const locale = useLocale();
  const known = useKnownBots();
  const waits = useAutomationWaits();
  const nameOf = useBotName();
  const { collapsed, toggle } = useCollapsedKeys("automationSectionsCollapsed");
  const { code, environmentId } = props;
  const { rest, sections } = props.list;
  const shown: ReadonlyArray<AutomationSection> =
    code.length === 0 || sections.some(({ kind }) => kind === "none")
      ? sections
      : [...sections, { key: "none", kind: "none", entries: [] }];
  const underHeading = (section: AutomationSection, entry: EnvironmentAutomation): UnderHeading => {
    const others = (automationBots(entry) ?? []).slice(1).map((ref) => nameOf(findBot(known, ref)));
    const { name } = entry.automation;
    return {
      name:
        section.kind === "bot" && section.found.state === "known"
          ? nameUnderBot(name, section.found.bot.name, locale)
          : name,
      others: others.length === 0 ? null : gt`with ${{ bots: others.join(", ") }}`,
    };
  };
  return (
    <>
      {shown.map((section) => {
        // A bot that works on two machines has a section under each.
        const key = `${environmentId}\n${section.key}`;
        const isOpen = !collapsed.has(key);
        const isLast = section.kind === "none";
        return (
          <View key={section.key}>
            <SectionHeading
              environmentId={environmentId}
              section={section}
              count={section.entries.length + (isLast ? code.length : 0)}
              calls={
                isOpen
                  ? []
                  : callsOnce([
                      ...section.entries.map((entry) => automationCall(entry, waits)),
                      ...(isLast ? code.flatMap(codeWorkflowCalls) : []),
                      // They wait for a person's yes, which is an answer too.
                      isLast && props.hasFilesToAllow ? "input" : null,
                    ])
              }
              isOpen={isOpen}
              onToggle={() => toggle(key)}
            />
            {isOpen
              ? section.entries.map((entry) => props.renderRow(entry, underHeading(section, entry)))
              : null}
            {isOpen && isLast ? props.codeRows : null}
          </View>
        );
      })}
      {rest.length === 0 ? null : (
        <>
          <Text
            accessibilityRole="header"
            textRole="caption"
            className="px-5 pb-1 pt-4 font-yunoo-medium text-foreground-muted"
          >
            {gt`Other automations`}
          </Text>
          {rest.map((entry) => props.renderRow(entry))}
        </>
      )}
      {shown.some(({ kind }) => kind === "none") ? null : props.codeRows}
    </>
  );
}
