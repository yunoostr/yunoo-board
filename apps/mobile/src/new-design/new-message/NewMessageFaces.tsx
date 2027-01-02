import { useNavigation } from "@react-navigation/native";
import * as Haptics from "expo-haptics";
import { isTriagePrompt } from "@yunoo/shared/triagePrompt";
import { T, useGT } from "gt-react-native";
import { type ReactNode, useRef } from "react";
import {
  type LayoutChangeEvent,
  Platform,
  Pressable,
  type ScrollViewInstance,
  View,
} from "react-native";

import { BotFace } from "../../components/BotFace";
import * as Dialog from "../../components/ui/Dialog";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { useNewTaskFlow } from "../../features/threads/new-task-flow-provider";
import { cn } from "../../lib/cn";
import { directoryBots } from "../../state/bot-directory.logic";
import { useHiddenInDemo } from "../../state/demo";
import { useProjects } from "../../state/entities";
import { useDiscussionsSpace } from "../discussions/discussions-space";
import { NdIcon } from "../NdIcon";
import { NdText } from "../NdText";
import { useLargeText } from "../useLargeText";
import { isMessageBot, type MessageBot, messageBotProject, messageBots } from "./new-message.logic";
import { useMessageBot } from "./useMessageBot";

const FACE = 64;
const COLUMN = 112;
const PER_ROW = 3;

/**
 * What stands over the field. A problem report without a project shows no face: its guide exists
 * only on the machine that prepared it, and a bot's project could be on another.
 */
export function NewMessageFaces(props: { readonly locked: boolean }) {
  const { isScratchDraft, prompt } = useNewTaskFlow();
  return isScratchDraft && isTriagePrompt(prompt) ? (
    <View className="flex-1 items-center justify-center px-6">
      <NdText accessibilityRole="header" className="text-center text-nd-muted">
        <T>What should we work on?</T>
      </NdText>
    </View>
  ) : (
    <TeamFaces locked={props.locked} />
  );
}

/** Who the message is for: the team's faces, in the middle of the page. They scroll when many. */
function TeamFaces(props: { readonly locked: boolean }) {
  const gt = useGT();
  const navigation = useNavigation();
  const hiddenInDemo = useHiddenInDemo();
  const flow = useNewTaskFlow();
  const projects = useProjects();
  const { directory, selection } = useDiscussionsSpace();
  const chosen = useMessageBot();
  const large = useLargeText();
  const faces = messageBots(
    directoryBots(directory),
    directory.showEnvironment && selection?.length !== 1,
    chosen,
  ).filter(
    // A report's guide exists only on the machine that prepared it.
    ({ environmentId: machineId }) =>
      !isTriagePrompt(flow.prompt) || machineId === flow.projectWithoutBot?.environmentId,
  );

  const choose = (face: MessageBot) => {
    if (chosen !== null && isMessageBot(face, chosen)) {
      void Haptics.selectionAsync();
      // The project chosen before the bot is gone: ask for one, rather than keep the bot's.
      if (flow.projectWithoutBot === null) navigation.navigate("NewTaskProject", {});
      flow.removeBot();
      return;
    }
    // From the project chosen without a bot: another bot's own says nothing about this one.
    const project = messageBotProject(face, projects, flow.projectWithoutBot);
    if (project === null) {
      const { bot, machine } = face;
      Dialog.alert(
        bot.name,
        gt`${{ name: bot.name }} has no project to work in on ${{ machine }}.`,
      );
      return;
    }
    void Haptics.selectionAsync();
    flow.setBot(face.bot.id, project);
  };

  // The keyboard takes most of the page: the chosen face then stays in what is left of it.
  const scroll = useRef<ScrollViewInstance>(null);
  const place = useRef({ grid: 0, face: 0, height: 0, offset: 0, page: 0 });
  const showChosen = (event: LayoutChangeEvent) => {
    place.current.page = event.nativeEvent.layout.height;
    if (chosen === null) return;
    requestAnimationFrame(() => {
      const { grid, face, height, offset, page } = place.current;
      const top = grid + face;
      if (top >= offset && top + height <= offset + page) return;
      scroll.current?.scrollTo({ y: Math.max(0, top - (page - height) / 2), animated: true });
    });
  };

  return (
    <ScreenScrollView
      ref={scroll}
      alwaysBounceVertical={false}
      contentInsetAdjustmentBehavior="never"
      contentContainerClassName="grow items-center justify-center"
      contentContainerStyle={{ paddingVertical: 12 }}
      keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
      keyboardShouldPersistTaps="handled"
      onLayout={showChosen}
      onScroll={(event) => {
        place.current.offset = event.nativeEvent.contentOffset.y;
      }}
      scrollEventThrottle={32}
      showsVerticalScrollIndicator={false}
      style={{ flex: 1 }}
      testID="new-message-faces"
    >
      <View
        className="w-full flex-row flex-wrap justify-center"
        style={{ maxWidth: COLUMN * PER_ROW }}
        onLayout={(event) => {
          place.current.grid = event.nativeEvent.layout.y;
        }}
      >
        {faces.map((face) => {
          const selected = chosen !== null && isMessageBot(face, chosen);
          return (
            <BotTile
              key={`${face.environmentId}:${face.bot.id}`}
              face={face}
              selected={selected}
              dimmed={chosen !== null && !selected}
              large={large}
              disabled={props.locked || face.state !== "ready"}
              onPress={() => choose(face)}
              onLayout={(event) => {
                if (!selected) return;
                place.current.face = event.nativeEvent.layout.y;
                place.current.height = event.nativeEvent.layout.height;
              }}
            />
          );
        })}
        {hiddenInDemo("NewBotPage") ? null : (
          <Tile
            label={gt`New bot`}
            name={gt`New bot`}
            dimmed={chosen !== null}
            large={large}
            disabled={props.locked}
            onPress={() =>
              navigation.navigate(
                "NewBotPage",
                selection === null ? undefined : { environmentId: selection[0]! },
              )
            }
          >
            <View
              className="items-center justify-center rounded-full bg-nd-bubble"
              style={{ width: FACE, height: FACE }}
            >
              <NdIcon name="plus" size={26} tintColorClassName="accent-nd-muted" />
            </View>
          </Tile>
        )}
      </View>
    </ScreenScrollView>
  );
}

function BotTile(
  props: Omit<TileProps, "label" | "name" | "note" | "children"> & { readonly face: MessageBot },
) {
  const gt = useGT();
  const { face, ...tile } = props;
  const { machine, state } = face;
  const { name } = face.bot;
  const detail =
    state === "away"
      ? gt`${{ machine }} is not answering.`
      : state === "connecting"
        ? gt`${{ machine }} is connecting.`
        : face.namesMachine
          ? machine
          : null;
  return (
    <Tile
      {...tile}
      dimmed={tile.dimmed || state !== "ready"}
      label={detail === null ? name : `${name}, ${detail}`}
      name={name}
      note={face.namesMachine ? machine : null}
    >
      <BotFace environmentId={face.environmentId} bot={face.bot} mood="idle" size={FACE} />
    </Tile>
  );
}

interface TileProps {
  /** What a screen reader says. */
  readonly label: string;
  readonly name: string;
  readonly note?: string | null;
  readonly selected?: boolean;
  readonly dimmed: boolean;
  /** Two to a row, with room for a name in large text. */
  readonly large: boolean;
  readonly disabled: boolean;
  readonly onPress: () => void;
  readonly onLayout?: (event: LayoutChangeEvent) => void;
  readonly children: ReactNode;
}

function Tile(props: TileProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{
        disabled: props.disabled,
        ...(props.selected === undefined ? {} : { selected: props.selected }),
      }}
      disabled={props.disabled}
      onPress={props.onPress}
      onLayout={props.onLayout}
      className={cn("items-center active:opacity-55", props.dimmed && "opacity-40")}
      style={{
        width: props.large ? "50%" : `${100 / PER_ROW}%`,
        gap: 16,
        paddingHorizontal: 4,
        paddingVertical: 12.5,
      }}
    >
      {props.children}
      <View className="max-w-full items-center">
        <NdText
          size="secondary"
          weight={props.selected ? "semibold" : "regular"}
          className="text-center"
          numberOfLines={props.large ? 2 : 1}
        >
          {props.name}
        </NdText>
        {props.note ? (
          <NdText size="note" className="text-center text-nd-muted" numberOfLines={1}>
            {props.note}
          </NdText>
        ) : null}
      </View>
    </Pressable>
  );
}
