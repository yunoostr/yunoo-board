import { useNavigation } from "@react-navigation/native";
import type { BotGroupId, EnvironmentId, SpaceId } from "@yunoo/contracts";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { BotFace } from "../../components/BotFace";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { useBotLead } from "../../features/bots/BotRows";
import { botFaceIsStale } from "../../features/bots/bots-list.logic";
import { useDisconnectedEnvironments } from "../../features/connection/useDisconnectedEnvironments";
import { useSelectWorkspaceDetail } from "../../features/layout/workspace/useSelectWorkspaceDetail";
import { cn } from "../../lib/cn";
import { type DirectoryBot, isSelected } from "../../state/bot-directory.logic";
import { useHiddenInDemo } from "../../state/demo";
import { useSpaceView } from "../../state/spaces";
import { BotActionsSheet } from "../discussions/BotActionsSheet";
import { useDiscussionsSpace } from "../discussions/discussions-space";
import { AwayMachinesRow } from "../discussions/MachineNotices";
import { ND } from "../metrics";
import { NdEmptyState } from "../NdEmptyState";
import { NdIcon } from "../NdIcon";
import { NdBotRow, NdRow, NdSectionTitle } from "../NdRow";
import { NdSheet } from "../NdSheet";
import { NdText } from "../NdText";
import { useSheetChoice } from "../useSheetChoice";
import { teamBlocks, type TeamSection } from "./team.logic";
import { useBotGroupEdits } from "./useBotGroupEdits";

function TeamRow(props: {
  readonly entry: DirectoryBot;
  readonly onOpen: () => void;
  readonly onMenu: () => void;
}) {
  const { entry } = props;
  const lead = useBotLead(entry);
  const stale = botFaceIsStale(entry);
  const role = entry.bot.role.trim();
  const decisions = entry.waiting?.count ?? 0;
  return (
    <View className={cn(entry.offline && "opacity-55")}>
      <NdBotRow
        face={
          <View className={cn(stale && "opacity-50")}>
            <BotFace
              environmentId={entry.environmentId}
              bot={entry.bot}
              mood={entry.mood}
              size={ND.botFace}
              smallBadge
              {...(decisions > 1 ? { count: decisions } : {})}
            />
          </View>
        }
        name={entry.bot.name}
        line={role}
        // The face says its state to those who see it.
        accessibilityLabel={[entry.bot.name, lead?.text ?? "", role].filter(Boolean).join(", ")}
        onPress={props.onOpen}
        onLongPress={props.onMenu}
      />
    </View>
  );
}

/** What this phone may do to the groups a space has on a machine; on one with a single space, to all. */
function useSpaceGroupEdits(environmentId: EnvironmentId, spaceId: SpaceId) {
  const of = useSpaceView().servers.get(environmentId);
  return useBotGroupEdits(
    environmentId,
    of === undefined || of.spaces.length < 2 ? null : { of, id: spaceId },
  );
}

interface TeamGroupRef {
  readonly environmentId: EnvironmentId;
  readonly spaceId: SpaceId;
  readonly id: BotGroupId;
  readonly name: string;
}

/** What can be done to a group. Mount it with a `key` per group. */
function TeamGroupSheet(props: {
  readonly group: TeamGroupRef;
  readonly open: boolean;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const { group } = props;
  const edits = useSpaceGroupEdits(group.environmentId, group.spaceId);
  const { choose, onClosed } = useSheetChoice(props.onClose);
  const groups = edits?.groups ?? [];
  const at = groups.findIndex((entry) => entry.id === group.id);
  // Its name as it is now: another device may have changed it since the sheet opened.
  const current = groups[at] ?? group;
  return (
    <NdSheet open={props.open} onClose={props.onClose} onClosed={onClosed} title={current.name}>
      <NdRow
        icon="pencil"
        title={gt`Rename group`}
        disabled={at < 0}
        onPress={choose(() => edits?.rename(current))}
      />
      <NdRow
        icon="arrow.up"
        title={gt({ context: "moves a row one place up in a list" })`Move up`}
        disabled={at <= 0}
        onPress={choose(() => edits?.step(group.id, -1))}
      />
      <NdRow
        icon="arrow.down"
        title={gt({ context: "moves a row one place down in a list" })`Move down`}
        disabled={at < 0 || at === groups.length - 1}
        onPress={choose(() => edits?.step(group.id, 1))}
      />
      <NdRow
        icon="trash"
        title={gt`Delete group`}
        disabled={at < 0}
        onPress={choose(() => edits?.remove(current))}
      />
    </NdSheet>
  );
}

/** The name of a group; touching it opens what can be done to it, where that is allowed. */
function TeamGroupTitle(props: {
  readonly environmentId: EnvironmentId;
  readonly spaceId: SpaceId;
  readonly title: string;
  readonly name: string;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const edits = useSpaceGroupEdits(props.environmentId, props.spaceId);
  if (edits === null) return <NdSectionTitle>{props.title}</NdSectionTitle>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`Actions for the group ${{ name: props.name }}`}
      onPress={props.onPress}
      className="flex-row items-center active:opacity-55"
      style={{ minHeight: ND.touch, gap: 12, paddingTop: 12, paddingHorizontal: ND.gutter }}
    >
      <NdText size="secondary" className="min-w-0 flex-1 text-nd-faint">
        {props.title}
      </NdText>
      <NdIcon name="ellipsis" size={ND.smallIcon} tintColorClassName="accent-nd-faint" />
    </Pressable>
  );
}

/** Puts the group in the space of its block. Not there while this phone may not change the groups. */
function NewGroupRow(props: {
  readonly environmentId: EnvironmentId;
  readonly spaceId: SpaceId;
  readonly place: string | null;
}) {
  const gt = useGT();
  const edits = useSpaceGroupEdits(props.environmentId, props.spaceId);
  if (edits === null) return null;
  return (
    <NdRow
      icon="plus"
      title={gt({ context: "title, names a new group of bots" })`New group`}
      {...(props.place === null ? {} : { trailing: props.place })}
      onPress={edits.create}
    />
  );
}

/** Every bot of the space, group by group: who they are, what they do, and where they stand. */
export function TeamScreen() {
  const gt = useGT();
  const navigation = useNavigation();
  const hiddenInDemo = useHiddenInDemo();
  const insets = useSafeAreaInsets();
  const selectDetail = useSelectWorkspaceDetail();
  const { directory, selection, environments, titled, nameOf } = useDiscussionsSpace();
  const away = useDisconnectedEnvironments(
    environments.filter(({ environmentId }) => isSelected(selection, environmentId)),
  );
  const [menu, setMenu] = useState<{ readonly entry: DirectoryBot; readonly open: boolean } | null>(
    null,
  );
  const [group, setGroup] = useState<{ readonly of: TeamGroupRef; readonly open: boolean } | null>(
    null,
  );
  const blocks = teamBlocks(directory, (space) => (titled ? nameOf(space) : null));
  const isEmpty = blocks.every(({ sections }) => sections.length === 0);

  const heading = (section: TeamSection) => {
    if (!section.titled) return null;
    const name = section.group?.name ?? gt`No group`;
    const title = section.place === null ? name : `${name} · ${section.place}`;
    if (section.group === null) return <NdSectionTitle>{title}</NdSectionTitle>;
    const { environmentId, spaceId } = section;
    const of = { environmentId, spaceId, ...section.group };
    return (
      <TeamGroupTitle
        environmentId={environmentId}
        spaceId={spaceId}
        title={title}
        name={name}
        onPress={() => setGroup({ of, open: true })}
      />
    );
  };
  return (
    <View className="flex-1 bg-nd-canvas">
      <AppBar
        title={gt`The team`}
        onBack={() => navigation.goBack()}
        actions={
          hiddenInDemo("NewBotPage")
            ? []
            : [
                {
                  accessibilityLabel: gt`New bot`,
                  icon: "plus",
                  onPress: () =>
                    navigation.navigate(
                      "NewBotPage",
                      selection === null ? undefined : { environmentId: selection[0]! },
                    ),
                },
              ]
        }
      />
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1 bg-nd-canvas"
        contentContainerStyle={{
          flexGrow: 1,
          paddingTop: 8,
          paddingBottom: Math.max(insets.bottom, 10) + 8,
        }}
      >
        {away.length === 0 ? null : <AwayMachinesRow machines={away} />}
        {blocks.map((block) => (
          <View key={block.key}>
            {block.sections.map((section) => (
              <View key={section.key}>
                {heading(section)}
                {section.bots.length === 0 ? (
                  <NdText
                    size="secondary"
                    className="text-nd-muted"
                    style={{ paddingHorizontal: ND.gutter, paddingVertical: 8 }}
                  >
                    {gt`No bot in this group yet. Hold a bot to put it here.`}
                  </NdText>
                ) : (
                  section.bots.map((entry) => (
                    <TeamRow
                      key={entry.bot.id}
                      entry={entry}
                      onOpen={() =>
                        selectDetail({
                          name: "Bot",
                          params: {
                            environmentId: String(entry.environmentId),
                            botId: String(entry.bot.id),
                          },
                        })
                      }
                      onMenu={() => {
                        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                        setMenu({ entry, open: true });
                      }}
                    />
                  ))
                )}
              </View>
            ))}
            {isEmpty ? null : (
              <NewGroupRow
                environmentId={block.environmentId}
                spaceId={block.spaceId}
                place={block.place}
              />
            )}
          </View>
        ))}
        {!isEmpty ? null : directory.loading ? (
          <View className="flex-1 justify-center">
            <AppActivityIndicator colorClassName="accent-nd-muted" />
          </View>
        ) : (
          <NdEmptyState>
            {directory.silent.length > 0 ? gt`No bots to show for now.` : gt`No bots yet.`}
          </NdEmptyState>
        )}
      </ScreenScrollView>
      {menu === null ? null : (
        <BotActionsSheet
          key={`${menu.entry.environmentId}:${menu.entry.bot.id}`}
          entry={menu.entry}
          open={menu.open}
          onClose={() => setMenu({ ...menu, open: false })}
        />
      )}
      {group === null ? null : (
        <TeamGroupSheet
          key={`${group.of.environmentId}:${group.of.id}`}
          group={group.of}
          open={group.open}
          onClose={() => setGroup({ ...group, open: false })}
        />
      )}
    </View>
  );
}
