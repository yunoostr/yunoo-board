import { useAtom } from "@effect/atom-react";
import { type StaticScreenProps, useNavigation } from "@react-navigation/native";
import {
  type ListedSpace,
  sameSpace,
  type SpaceRef,
  spaceRefOf,
} from "@yunoo/client-runtime/state/open-space";
import type { AtomCommandResult } from "@yunoo/client-runtime/state/runtime";
import { spaceOfBot } from "@yunoo/client-runtime/state/spaces";
import {
  type BotId,
  type EnvironmentId,
  SPACE_COLORS,
  SPACE_ICONS,
  SpaceRejectedError,
} from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react-native";
import { type ReactNode, useId, useRef, useState } from "react";
import { Pressable, type TextInputInstance, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";

import { BotFace } from "../../components/BotFace";
import { AppBar } from "../../components/ui/AppBar";
import { AppTextInput } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { Menu } from "../../components/ui/Menu";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { useDiscardGuard } from "../../features/bots/useDiscardGuard";
import { cn } from "../../lib/cn";
import { useBotDirectory } from "../../state/bot-directory";
import { directoryBots } from "../../state/bot-directory.logic";
import {
  spaceEnvironment,
  useEditableSpaceMachines,
  useOpenSpace,
  useSpaceView,
  whenSpaceListed,
} from "../../state/spaces";
import { useAtomCommand } from "../../state/use-atom-command";
import { useSavedEnvironmentLabels } from "../../state/use-remote-environment-registry";
import { ND } from "../metrics";
import { NdIcon } from "../NdIcon";
import { NdPageActions, NdPill } from "../NdPill";
import { NdRow, NdSectionTitle } from "../NdRow";
import { NdText, useNewDesignTextStyle } from "../NdText";
import { keptSpaceImageAtom } from "./space-picture";
import {
  knownSpaceIcon,
  LargeSpaceImage,
  SpaceGlyph,
  spaceLetter,
  SpaceMark,
  SpacePicture,
} from "./SpaceImage";
import { spaceNameProblem } from "./spaces.logic";
import { usePickPicture } from "./usePickPicture";
import { useSpaceOrder, useSpaceOutcome } from "./useSpaceActions";

const isSpaceRejectedError = Schema.is(SpaceRejectedError);

type SpaceFormParams = {
  /** The space to change; a new one when absent. */
  readonly space?: SpaceRef;
};

const NAME_MAX_LENGTH = 64;
const GAP = 4;
const PICTURE = 104;

function useColorNames(): Readonly<Record<(typeof SPACE_COLORS)[number], string>> {
  const gt = useGT();
  return {
    "#c8643c": gt({ context: "a color" })`Clay`,
    "#a8842c": gt({ context: "a color" })`Ochre`,
    "#4f7d4a": gt({ context: "a color" })`Green`,
    "#2f8078": gt({ context: "a color" })`Lagoon`,
    "#3f6f8f": gt({ context: "a color" })`Blue`,
    "#5a5fb0": gt({ context: "a color" })`Indigo`,
    "#86569c": gt({ context: "a color" })`Purple`,
    "#b04c72": gt({ context: "a color" })`Pink`,
    "#6b6b6b": gt({ context: "a color" })`Gray`,
  };
}

function useIconNames(): Readonly<Record<(typeof SPACE_ICONS)[number], string>> {
  const gt = useGT();
  return {
    house: gt({ context: "an icon to choose" })`House`,
    briefcase: gt({ context: "an icon to choose" })`Briefcase`,
    book: gt({ context: "an icon to choose" })`Book`,
    sprout: gt({ context: "an icon to choose" })`Sprout`,
    camera: gt({ context: "an icon to choose" })`Camera`,
    graduation: gt({ context: "an icon to choose" })`Graduation cap`,
    heart: gt({ context: "an icon to choose" })`Heart`,
    music: gt({ context: "an icon to choose" })`Music`,
    palette: gt({ context: "an icon to choose" })`Palette`,
    plane: gt({ context: "an icon to choose" })`Plane`,
  };
}

/** Things to touch side by side, `columns` to a line, each as wide as the others. */
function Grid(props: {
  readonly columns: number;
  readonly label: string;
  readonly role?: "radiogroup";
  readonly children: ReadonlyArray<ReactNode>;
}) {
  const { columns, children } = props;
  const lines = Array.from({ length: Math.ceil(children.length / columns) }, (_, line) =>
    children.slice(line * columns, (line + 1) * columns),
  );
  return (
    <View
      accessibilityLabel={props.label}
      {...(props.role === undefined ? {} : { accessibilityRole: props.role })}
      style={{ gap: GAP, paddingHorizontal: ND.bubbleGutter }}
    >
      {lines.map((line, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- a line is only its place
        <View key={index} className="flex-row" style={{ gap: GAP }}>
          {line}
          {Array.from({ length: columns - line.length }, (_, missing) => (
            <View key={`room-${missing}`} className="flex-1" />
          ))}
        </View>
      ))}
    </View>
  );
}

/** One color, one icon or one bot, on a fill once chosen. */
function Cell(props: {
  readonly label: string;
  readonly role: "radio" | "checkbox";
  readonly chosen: boolean;
  readonly height: number;
  readonly disabled: boolean;
  readonly onPress: () => void;
  readonly children: ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole={props.role}
      accessibilityLabel={props.label}
      accessibilityState={{ checked: props.chosen, disabled: props.disabled }}
      disabled={props.disabled}
      onPress={props.onPress}
      className={cn(
        "min-w-0 flex-1 items-center justify-center active:opacity-55",
        props.chosen && "bg-nd-fill",
      )}
      style={{ minHeight: props.height, borderRadius: ND.bubbleRadius }}
    >
      {props.children}
    </Pressable>
  );
}

/** Makes a space, or changes one: its name, its picture and its bots. */
export function SpaceFormScreen({ route }: StaticScreenProps<SpaceFormParams | undefined>) {
  const gt = useGT();
  const navigation = useNavigation();
  const view = useSpaceView();
  const editable = useEditableSpaceMachines();
  const machineLabels = useSavedEnvironmentLabels();
  const openSpace = useOpenSpace();
  const succeeded = useSpaceOutcome();
  const colorNames = useColorNames();
  const iconNames = useIconNames();
  const nameStyle = useNewDesignTextStyle("profileTitle");
  const create = useAtomCommand(spaceEnvironment.create, { reportFailure: false });
  const update = useAtomCommand(spaceEnvironment.update, { reportFailure: false });
  const nameRef = useRef<TextInputInstance>(null);

  // As the page opened: a change made elsewhere meanwhile does not rewrite what is typed.
  const [edited] = useState((): ListedSpace | null => {
    const ref = route.params?.space;
    return ref === undefined
      ? null
      : (view.spaces.find((space) => sameSpace(spaceRefOf(space), ref)) ?? null);
  });
  const [environmentId, setEnvironmentId] = useState<EnvironmentId | null>(() => {
    if (edited !== null) return edited.environmentId;
    const open = view.open?.environmentId;
    return open !== undefined && editable.includes(open) ? open : (editable[0] ?? null);
  });
  const order = useSpaceOrder(environmentId);
  const directory = useBotDirectory(environmentId);
  const bots = environmentId === null ? [] : directoryBots(directory);
  const server = environmentId === null ? undefined : view.servers.get(environmentId);
  const spaces = view.spaces.filter((space) => space.environmentId === environmentId);
  const [before] = useState<ReadonlyArray<BotId>>(() =>
    edited === null || server === undefined
      ? []
      : bots.flatMap(({ bot }) => (spaceOfBot(server, bot.id) === edited.id ? [bot.id] : [])),
  );
  const [typed, setTyped] = useState(edited?.name ?? "");
  const [firstColor] = useState(
    () =>
      edited?.color ??
      SPACE_COLORS.find((candidate) => !spaces.some((space) => space.color === candidate)) ??
      SPACE_COLORS[0],
  );
  const [color, setColor] = useState<string>(firstColor);
  const [icon, setIcon] = useState<string | null>(edited?.icon ?? null);
  const formId = useId();
  const [image, setImage] = useAtom(keptSpaceImageAtom(formId));
  const pick = usePickPicture();
  const [chosen, setChosen] = useState<ReadonlyArray<BotId>>(before);
  const [submitted, setSubmitted] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Two touches can arrive before the render that disables the button.
  const running = useRef(false);

  const isDefault = edited?.isDefault === true;
  const hasImage = image === undefined ? edited?.image !== undefined : image !== null;
  const newImage = image === null && edited?.image === undefined ? undefined : image;
  const name = typed.trim();
  const others = spaces.filter((space) => space.id !== edited?.id);
  const problem = refused === name ? "taken" : spaceNameProblem(name, others, isDefault);
  // An empty field is only a fault once the person tried to go on without a name.
  const shownProblem = problem === "missing" && !submitted ? null : problem;
  const serverLabel = environmentId === null ? "" : (machineLabels.get(environmentId) ?? "");
  const addBots = chosen.filter((id) => !before.includes(id));
  const removeBots = before.filter((id) => !chosen.includes(id));
  const dirty =
    name !== (edited?.name ?? "") ||
    color !== firstColor ||
    icon !== (edited?.icon ?? null) ||
    newImage !== undefined ||
    addBots.length + removeBots.length > 0;
  const leave = useDiscardGuard({
    dirty,
    busy,
    title: edited === null ? gt`Discard this space?` : gt`Discard your changes?`,
    message: gt`Nothing has been saved yet.`,
  });

  const failed = <A, E>(result: AtomCommandResult<A, E>, title: string) => {
    const error = result._tag === "Success" ? null : Cause.squash(result.cause);
    if (isSpaceRejectedError(error) && error.reason === "name-taken") {
      // Another device took it since.
      setRefused(name);
      nameRef.current?.focus();
      return true;
    }
    return !succeeded(result, title);
  };

  const save = async (at: EnvironmentId) => {
    if (edited === null) {
      const result = await create({
        environmentId: at,
        input: {
          name,
          color,
          icon,
          ...(typeof image === "string" ? { image } : {}),
          ...(chosen.length === 0 ? {} : { addBots: chosen }),
        },
      });
      if (failed(result, gt`Could not create ${{ space: name }}`)) return false;
      if (result._tag !== "Success") return false;
      const made = { environmentId: at, spaceId: result.value.id };
      await whenSpaceListed(made);
      openSpace(made);
      return true;
    }
    const changes = {
      ...(name === edited.name ? {} : { name: name === "" ? null : name }),
      ...(color === edited.color ? {} : { color }),
      ...(icon === edited.icon ? {} : { icon }),
      ...(newImage === undefined ? {} : { image: newImage }),
      ...(addBots.length === 0 ? {} : { addBots }),
      ...(removeBots.length === 0 ? {} : { removeBots }),
    };
    if (Object.keys(changes).length === 0) return true;
    const result = await update({ environmentId: at, input: { id: edited.id, ...changes } });
    return !failed(result, gt`Could not save ${{ space: edited.name }}`);
  };

  const submit = async () => {
    setSubmitted(true);
    if (problem !== null) {
      nameRef.current?.focus();
      return;
    }
    if (environmentId === null || running.current) return;
    running.current = true;
    setBusy(true);
    const saved = await save(environmentId);
    running.current = false;
    setBusy(false);
    if (saved) leave();
  };

  const importImage = async () => {
    const picture = await pick();
    // The person may have left while the picture was opened.
    if (picture === null || !navigation.isFocused()) return;
    navigation.navigate("PlaceSpaceImage", { formId, picture });
  };

  const knownIcon = knownSpaceIcon(icon);
  return (
    <View className="flex-1 bg-nd-canvas">
      <AppBar
        title={
          edited === null
            ? gt({ context: "title of the page that makes a space, a set of bots" })`New space`
            : gt`Edit the space`
        }
        onBack={() => navigation.goBack()}
        guardBack={dirty || busy}
        {...(edited === null || isDefault
          ? {}
          : {
              menus: [
                {
                  title: gt`More actions`,
                  icon: "ellipsis" as const,
                  items: [
                    {
                      id: "delete",
                      title: gt({ context: "deletes a space" })`Delete`,
                      icon: "trash",
                      destructive: true,
                      onPress: () => order.remove(edited, leave),
                    },
                  ],
                },
              ],
            })}
      />
      <KeyboardAvoidingView automaticOffset behavior="padding" className="flex-1">
        <ScreenScrollView
          className="flex-1 bg-nd-canvas"
          contentInsetAdjustmentBehavior="automatic"
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingTop: 8, paddingBottom: 16 }}
        >
          <View className="items-center">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={hasImage ? gt`Change the image` : gt`Add an image`}
              disabled={busy}
              onPress={() => void importImage()}
              className="active:opacity-55"
            >
              {typeof image === "string" ? (
                <SpacePicture uri={image} size={PICTURE} />
              ) : edited !== null && hasImage ? (
                <LargeSpaceImage space={edited} size={PICTURE} />
              ) : (
                <SpaceMark space={{ name, color, icon }} size={PICTURE} />
              )}
              <View
                className="absolute items-center justify-center rounded-full border-nd-canvas bg-nd-fill"
                style={{ width: 46, height: 46, right: -12, bottom: -12, borderWidth: 4 }}
              >
                <NdIcon name="photo" size={20} tintColorClassName="accent-nd-fill-text" />
              </View>
            </Pressable>
          </View>
          <AppTextInput
            ref={nameRef}
            className="min-h-0 rounded-none border-0 bg-transparent text-center font-yunoo-bold text-nd-text"
            style={[
              nameStyle,
              {
                minHeight: ND.touch,
                marginTop: 8,
                paddingHorizontal: ND.gutter,
                paddingVertical: 4,
              },
            ]}
            value={typed}
            onChangeText={setTyped}
            placeholder={isDefault && serverLabel !== "" ? serverLabel : gt`Name of the space`}
            accessibilityLabel={gt`Name of the space`}
            maxLength={NAME_MAX_LENGTH}
            editable={!busy}
            autoFocus={edited === null}
            autoCorrect={false}
            returnKeyType="done"
          />
          {shownProblem === null ? null : (
            <NdText
              size="secondary"
              accessibilityRole="alert"
              accessibilityLiveRegion="polite"
              className="text-center text-nd-negative"
              style={{ paddingHorizontal: ND.gutter }}
            >
              {shownProblem === "taken"
                ? gt`Another space already has this name.`
                : gt`Give this space a name.`}
            </NdText>
          )}
          <View style={{ height: 14 }} />
          {hasImage ? (
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => setImage(null)}
              className="self-center justify-center active:opacity-55"
              style={{ minHeight: ND.touch, paddingHorizontal: ND.gutter }}
            >
              <NdText className="text-nd-muted">
                {gt({ context: "button, takes the image of a space away" })`Remove`}
              </NdText>
            </Pressable>
          ) : (
            <>
              <View style={{ height: 4 }} />
              <Grid columns={5} label={gt`Color`} role="radiogroup">
                {SPACE_COLORS.map((value) => (
                  <Cell
                    key={value}
                    role="radio"
                    label={colorNames[value]}
                    chosen={value === color}
                    height={ND.touch}
                    disabled={busy}
                    onPress={() => setColor(value)}
                  >
                    <View
                      className="rounded-full"
                      style={{ width: 28, height: 28, backgroundColor: value }}
                    />
                  </Cell>
                ))}
              </Grid>
              <View style={{ height: 20 }} />
              <Grid columns={6} label={gt`Icon`} role="radiogroup">
                {[
                  <Cell
                    key="letter"
                    role="radio"
                    label={gt`First letter`}
                    chosen={knownIcon === null}
                    height={48}
                    disabled={busy}
                    onPress={() => setIcon(null)}
                  >
                    <NdText
                      weight="semibold"
                      className={knownIcon === null ? "text-nd-fill-text" : "text-nd-muted"}
                      allowFontScaling={false}
                    >
                      {spaceLetter(name)}
                    </NdText>
                  </Cell>,
                  ...SPACE_ICONS.map((value) => (
                    <Cell
                      key={value}
                      role="radio"
                      label={iconNames[value]}
                      chosen={value === knownIcon}
                      height={48}
                      disabled={busy}
                      onPress={() => setIcon(value)}
                    >
                      <SpaceGlyph
                        icon={value}
                        size={ND.icon}
                        colorClassName={
                          value === knownIcon ? "accent-nd-fill-text" : "accent-nd-muted"
                        }
                      />
                    </Cell>
                  )),
                ]}
              </Grid>
            </>
          )}
          {edited === null && editable.length > 1 ? (
            <View style={{ marginTop: 14 }}>
              <Menu
                accessible
                accessibilityRole="button"
                accessibilityLabel={`${gt`Environment`}, ${serverLabel}`}
                title={gt`Environment`}
                actions={editable.map((id) => ({
                  id,
                  title: machineLabels.get(id) ?? "",
                  state: id === environmentId ? ("on" as const) : ("off" as const),
                }))}
                onPressAction={({ nativeEvent }) => {
                  const next = editable.find((id) => id === nativeEvent.event);
                  if (next === undefined || next === environmentId) return;
                  setEnvironmentId(next);
                  setChosen([]);
                }}
              >
                <View>
                  <NdRow title={gt`Environment`} trailing={serverLabel} chevron />
                </View>
              </Menu>
            </View>
          ) : null}
          {bots.length === 0 ? null : (
            <>
              <View style={{ height: 12 }} />
              <NdSectionTitle>
                {gt({ context: "the bots of a space, title above their faces" })`Its bots`}
              </NdSectionTitle>
              <Grid
                columns={4}
                label={gt({ context: "the bots of a space, title above their faces" })`Its bots`}
              >
                {bots.map(({ bot, environmentId: at }) => {
                  const checked = chosen.includes(bot.id);
                  // It leaves the default space by joining another one.
                  const stays = isDefault && before.includes(bot.id);
                  const now =
                    server === undefined
                      ? undefined
                      : spaces.find((space) => space.id === spaceOfBot(server, bot.id));
                  return (
                    <Cell
                      key={bot.id}
                      role="checkbox"
                      label={
                        stays
                          ? gt`${{ bot: bot.name }}, choose another space to take it out`
                          : checked || now === undefined || now.id === edited?.id
                            ? bot.name
                            : gt`${{ bot: bot.name }}, now in ${{ space: now.name }}`
                      }
                      chosen={checked}
                      height={84}
                      disabled={busy}
                      onPress={() => {
                        if (stays) {
                          Dialog.alert(bot.name, gt`Choose another space to take it out.`);
                          return;
                        }
                        setChosen(
                          checked ? chosen.filter((id) => id !== bot.id) : [...chosen, bot.id],
                        );
                      }}
                    >
                      <View className="w-full items-center" style={{ gap: 4, paddingVertical: 8 }}>
                        <BotFace environmentId={at} bot={bot} mood="idle" size={44} />
                        <NdText
                          size="caption"
                          className={cn(
                            "text-center",
                            checked ? "text-nd-fill-text" : "text-nd-muted",
                          )}
                          numberOfLines={1}
                          style={{ paddingHorizontal: 4 }}
                        >
                          {bot.name}
                        </NdText>
                      </View>
                    </Cell>
                  );
                })}
              </Grid>
            </>
          )}
        </ScreenScrollView>
        <NdPageActions>
          <NdPill
            strong
            className="flex-1"
            label={edited === null ? gt`Create the space` : gt`Save`}
            busy={busy}
            disabled={environmentId === null || !editable.includes(environmentId)}
            onPress={() => void submit()}
          />
        </NdPageActions>
      </KeyboardAvoidingView>
    </View>
  );
}
