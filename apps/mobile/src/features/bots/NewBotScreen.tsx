import { type StaticScreenProps, useNavigation } from "@react-navigation/native";
import { type BotGroupId, type EnvironmentId, YUNOO_COLORS } from "@yunoo/contracts";
import { type BotLook, botPictureOf, RANDOM_BOT_ACCESSORIES } from "@yunoo/shared/botLook";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { View } from "react-native";

import { Bouille } from "../../components/Bouille";
import { AppText as Text } from "../../components/ui/AppText";
import { useEnvironmentBots } from "../../state/bot-directory";
import { botLookPartsOf, lookWithin } from "../../state/bot-look.logic";
import { useEnvironmentServerConfig } from "../../state/entities";
import { useSpaceView } from "../../state/spaces";
import { useBotCreationOptions, useBotGroups, useCreateBot } from "../../state/new-bot";
import {
  afterCreationTry,
  afterEnvironmentChoice,
  creationNotice,
  NO_CREATION_TRIES,
  resolveCreationEnvironmentId,
} from "../../state/new-bot.logic";
import { useConjunction } from "../automations/automationText";
import { NewBotSpaceRow, useNewBotSpace } from "../../new-design/spaces/new-bot-space";
import { BotComposer, COMPOSED_FACE_SIZE } from "./BotComposer";
import { SheetPickerRow } from "./SheetPickerRow";
import { useDiscardGuard } from "./useDiscardGuard";

type NewBotParams = {
  /** The environment the Bots tab shows; absent for all of them. */
  readonly environmentId?: EnvironmentId;
};

const NO_GROUP = "";

/** The face the screen opens on: only its accessory is drawn at random. */
const firstLook = (): BotLook => ({
  shape: "round",
  color: YUNOO_COLORS[4],
  accessory: RANDOM_BOT_ACCESSORIES[Math.floor(Math.random() * RANDOM_BOT_ACCESSORIES.length)]!,
});

export function NewBotScreen({ route }: StaticScreenProps<NewBotParams | undefined>) {
  const gt = useGT();
  const conjunction = useConjunction();
  const navigation = useNavigation();
  const createBot = useCreateBot();
  const options = useBotCreationOptions();
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [opened] = useState(firstLook);
  const [picked, setPicked] = useState<Partial<BotLook> | null>(null);
  const [chosenEnvironmentId, setChosenEnvironmentId] = useState<EnvironmentId | null>(null);
  const [tries, setTries] = useState(NO_CREATION_TRIES);
  const [groupId, setGroupId] = useState<BotGroupId | null>(null);
  const [busy, setBusy] = useState(false);
  // Two touches can arrive before the render that disables the button.
  const running = useRef(false);

  const openSpace = useSpaceView().open;
  const environmentId =
    tries.pinnedId ??
    resolveCreationEnvironmentId(
      options,
      chosenEnvironmentId,
      openSpace?.parts.find((part) =>
        options.some((option) => option.environmentId === part && option.canCreate),
      ) ??
        route.params?.environmentId ??
        null,
    );
  const space = useNewBotSpace(environmentId);
  const environment = options.find((option) => option.environmentId === environmentId);
  const config = useEnvironmentServerConfig(environmentId);
  const parts = botLookPartsOf(config?.environment ?? null);
  const team = useEnvironmentBots(environmentId);
  const look = lookWithin(parts, { ...opened, ...picked });
  const groups = space.groupsOf(useBotGroups(environmentId));
  const group = groups.find((entry) => entry.id === groupId) ?? null;
  const trimmedName = name.trim();
  // The bot exists, without its group: another touch must not create a copy.
  const created = tries.last?.status === "unplaced";
  const unansweredBy = conjunction(tries.unanswered.map((entry) => entry.label));
  const leave = useDiscardGuard({
    dirty:
      !created &&
      (trimmedName !== "" || role.trim() !== "" || picked !== null || tries.unanswered.length > 0),
    busy,
    title: gt`Discard this bot?`,
    message:
      tries.unanswered.length === 0
        ? gt`Nothing has been created yet.`
        : gt`It may already have been created on ${{ machine: unansweredBy }}: check your bots.`,
  });

  const submit = async () => {
    if (running.current || environment === undefined || created) return;
    running.current = true;
    setBusy(true);
    setTries((before) => ({ ...before, last: null }));
    // A call that throws tells nothing of what the server did.
    const outcome = await createBot({
      environmentId: environment.environmentId,
      name: trimmedName === "" ? gt`New bot` : trimmedName,
      role: role.trim(),
      picture: botPictureOf(look),
      group: group === null ? null : { id: group.id, name: group.name },
      spaceId: space.spaceId,
    }).catch(() => ({ status: "failed", refused: false }) as const);
    setBusy(false);
    running.current = false;
    if (outcome.status === "created") {
      leave();
      return;
    }
    setTries((before) => afterCreationTry(before, environment, outcome));
  };

  const notice = creationNotice(tries);
  const error =
    notice === null
      ? environmentId === null
        ? gt`No connected environment lets you create a bot.`
        : null
      : notice.kind === "unplaced"
        ? gt`The bot is created, but couldn't be placed in ${{ group: notice.groupName }}.`
        : notice.kind === "refused"
          ? gt`Could not create the bot. Nothing was created.`
          : notice.kind === "refused-after-unanswered"
            ? gt`Could not create the bot this time. It may already exist on ${{ machine: unansweredBy }}, which did not confirm an earlier try: check your bots.`
            : gt`No confirmation from ${{ machine: unansweredBy }}: the bot may already exist there. Check your bots before you try again.`;

  return (
    <BotComposer
      title={gt`New bot`}
      face={<Bouille {...look} state="idle" size={COMPOSED_FACE_SIZE} tappable />}
      name={name}
      role={role}
      onNameChange={setName}
      onRoleChange={setRole}
      look={look}
      worn
      parts={parts}
      team={team}
      onLookChange={(part) => setPicked((before) => ({ ...before, ...part }))}
      locked={busy || created}
      error={error}
      submit={{
        label: trimmedName === "" ? gt`Create the bot` : gt`Create ${{ name: trimmedName }}`,
        onPress: () => void submit(),
        disabled: environment?.canCreate !== true || config === null || created,
        loading: busy,
      }}
      dismissLabel={created ? gt`Done` : gt`Cancel`}
      onDismiss={() => navigation.goBack()}
    >
      <View
        className="overflow-hidden rounded-[20px] bg-grouped-card"
        pointerEvents={busy || created ? "none" : "auto"}
      >
        <SheetPickerRow
          icon="desktopcomputer"
          label={gt`Environment`}
          value={environment?.label ?? gt`None connected`}
          actions={options.map((option) => ({
            id: option.environmentId,
            title: option.label,
            state: option.environmentId === environmentId ? "on" : "off",
            attributes: { disabled: !option.canCreate },
          }))}
          onSelect={(id) => {
            const next = options.find((option) => option.environmentId === id);
            if (next === undefined || next.environmentId === environmentId) return;
            setChosenEnvironmentId(next.environmentId);
            setTries(afterEnvironmentChoice);
            setGroupId(null);
          }}
        />
        {space.choice === null ? null : (
          <NewBotSpaceRow choice={space.choice} onChosen={() => setGroupId(null)} />
        )}
        <SheetPickerRow
          separated
          icon="square.grid.2x2"
          label={gt`Group`}
          value={group?.name ?? gt`No group`}
          disabled={environmentId === null}
          actions={[
            {
              id: NO_GROUP,
              title: gt`No group`,
              state: group === null ? "on" : "off",
              attributes: { disabled: false },
            },
            ...groups.map((entry) => ({
              id: entry.id,
              title: entry.name,
              state: entry.id === group?.id ? ("on" as const) : ("off" as const),
              attributes: { disabled: false },
            })),
          ]}
          onSelect={(id) => setGroupId(groups.find((entry) => entry.id === id)?.id ?? null)}
        />
      </View>
      <Text className="px-4 text-center text-base text-foreground-muted">
        {gt`Model, instructions and skills: the default settings. You change them from the desktop.`}
      </Text>
    </BotComposer>
  );
}
