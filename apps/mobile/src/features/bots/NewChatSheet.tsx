import { StackActions, useNavigation, useRoute } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { BotFace } from "../../components/BotFace";
import { AppBar } from "../../components/ui/AppBar";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { cn } from "../../lib/cn";
import { uuidv4 } from "../../lib/uuid";
import { useNewFrame } from "../../new-design/frame/new-frame-context";
import { useNewChatDirectory, useNewChatScope } from "../../new-design/spaces/new-chat-space";
import { directoryBots } from "../../state/bot-directory.logic";
import { useHiddenInDemo } from "../../state/demo";
import {
  createNewTaskDraft,
  setStickyComposerModelSelection,
  updateComposerDraftSettings,
} from "../../state/use-composer-drafts";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { type NewChatBotTile, newChatBotTiles } from "./new-chat.logic";
import { SheetPickerRow } from "./SheetPickerRow";
import { useNewChatSelection } from "./useNewChatSelection";

const FACE_SIZE = 64;

function SectionTitle(props: { readonly children: string }) {
  return (
    <Text accessibilityRole="header" className="px-1 text-base text-foreground-muted">
      {props.children}
    </Text>
  );
}

function BotTile(props: { readonly tile: NewChatBotTile; readonly onPress: () => void }) {
  const gt = useGT();
  const { entry, disabled } = props.tile;
  const name = entry.bot.name;
  const machine = entry.environmentLabel;
  const status = !disabled
    ? null
    : entry.away
      ? gt`${{ machine }} is not answering.`
      : gt`${{ machine }} is connecting.`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={status === null ? name : `${name}, ${status}`}
      accessibilityState={{ disabled }}
      disabled={disabled}
      className={cn("w-1/4 items-center gap-2 py-2 active:opacity-70", disabled && "opacity-45")}
      onPress={props.onPress}
    >
      <BotFace environmentId={entry.environmentId} bot={entry.bot} mood="idle" size={FACE_SIZE} />
      <Text numberOfLines={1} className="max-w-full px-1 text-base text-foreground">
        {name}
      </Text>
    </Pressable>
  );
}

/**
 * The "New chat" sheet: a bot to talk to, a new bot, or a thread without a bot with its project,
 * environment and agent.
 */
export function NewChatSheet() {
  const gt = useGT();
  const navigation = useNavigation();
  const hiddenInDemo = useHiddenInDemo();
  const newFrame = useNewFrame();
  const route = useRoute();
  const insets = useSafeAreaInsets();
  const selectDetail = useSelectWorkspaceDetail();
  const selection = useNewChatSelection(route.key);
  const { project, environment, agent, picked } = selection;
  const scope = useNewChatScope();
  const newBotAt = typeof scope === "string" ? scope : scope?.[0];
  const tiles = newChatBotTiles(directoryBots(useNewChatDirectory()));

  const openBot = (tile: NewChatBotTile) => {
    selectDetail({
      name: "Bot",
      params: {
        environmentId: String(tile.entry.environmentId),
        botId: String(tile.entry.bot.id),
        focusComposer: true,
      },
    });
  };

  const openThread = () => {
    if (!selection.canOpenThread || project === null) return;
    const target = { environmentId: project.environmentId, projectId: project.id };
    const explicit = picked.model !== null || picked.runtimeMode !== null;
    // An agent picked here lives on the draft, which outranks the project's default.
    const draftId = explicit ? createNewTaskDraft(target) : undefined;
    if (draftId !== undefined) {
      updateComposerDraftSettings(draftId, {
        ...(picked.model === null ? {} : { modelSelection: picked.model }),
        ...(picked.runtimeMode === null ? {} : { runtimeMode: picked.runtimeMode }),
      });
      if (picked.model !== null) setStickyComposerModelSelection(picked.model);
    }
    selectDetail({
      name: "Thread",
      params: {
        draft: {
          requestId: uuidv4(),
          environmentId: String(project.environmentId),
          projectId: String(project.id),
          ...(draftId === undefined ? {} : { draftId }),
        },
      },
    });
  };

  return (
    <View collapsable={false} className="flex-1 bg-sheet">
      <AppBar
        title={gt`New chat`}
        hideBottomBorder
        onClose={() => navigation.goBack()}
        closeAccessibilityLabel={gt`Close new chat`}
      />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        contentContainerClassName="gap-3 px-4 pt-3"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) + 16 }}
      >
        <SectionTitle>{gt`With a bot`}</SectionTitle>
        <View className="flex-row flex-wrap">
          {tiles.map((tile) => (
            <BotTile
              key={`${tile.entry.environmentId}:${tile.entry.bot.id}`}
              tile={tile}
              onPress={() => openBot(tile)}
            />
          ))}
          {hiddenInDemo(newFrame ? "NewBotPage" : "NewBot") ? null : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`New bot`}
              className="w-1/4 items-center gap-2 py-2 active:opacity-70"
              onPress={() => {
                const params = newBotAt === undefined ? {} : { environmentId: newBotAt };
                // A page cannot open over a sheet, so it takes its place.
                if (newFrame) navigation.dispatch(StackActions.replace("NewBotPage", params));
                else navigation.navigate("NewBot", params);
              }}
            >
              <View
                className="items-center justify-center rounded-full border border-dashed border-border"
                style={{ width: FACE_SIZE, height: FACE_SIZE }}
              >
                <SymbolView name="plus" size={26} tintColorClassName="accent-icon-muted" />
              </View>
              <Text numberOfLines={1} className="max-w-full px-1 text-base text-foreground-muted">
                {gt`New bot`}
              </Text>
            </Pressable>
          )}
        </View>
        <View className="pt-3">
          <SectionTitle>{gt`Without a bot`}</SectionTitle>
        </View>
        <View className="overflow-hidden rounded-[20px] bg-grouped-card">
          <SheetPickerRow
            icon="folder"
            label={gt`Project`}
            value={project?.title ?? gt`None`}
            onPress={() =>
              navigation.navigate("NewTaskProject", {
                chatKey: route.key,
                ...(project === null ? {} : { chatEnvironmentId: String(project.environmentId) }),
              })
            }
          />
          <SheetPickerRow
            separated
            icon="desktopcomputer"
            label={gt`Environment`}
            value={environment?.label ?? gt`None connected`}
            actions={selection.environmentChoices.map((choice) => ({
              id: choice.environmentId,
              title: choice.label,
              state: choice.environmentId === project?.environmentId ? "on" : "off",
              attributes: { disabled: !choice.selectable },
            }))}
            onSelect={(id) => {
              const next = selection.environmentChoices.find(
                (choice) => choice.environmentId === id,
              );
              if (next !== undefined) selection.chooseEnvironment(next.environmentId);
            }}
          />
          <SheetPickerRow
            separated
            icon="bolt"
            label={gt`Agent`}
            value={agent.label ?? gt`None`}
            disabled={project === null}
            onPress={() => navigation.navigate("NewChatAgent", { chatKey: route.key })}
          />
        </View>
        <Button
          tone="primary"
          fullWidth
          label={gt`Open a thread`}
          disabled={!selection.canOpenThread}
          onPress={openThread}
        />
        {selection.projectAway && environment !== null ? (
          <Text
            accessibilityRole="alert"
            className="px-1 text-center text-base text-foreground-muted"
          >
            {gt`${{ machine: environment.label }} is not answering.`}
          </Text>
        ) : null}
      </ScrollView>
    </View>
  );
}
