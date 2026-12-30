import { type BotGroupId, type EnvironmentId, YUNOO_COLORS } from "@yunoo/contracts";
import { type BotLook, botPictureOf, RANDOM_BOT_ACCESSORIES } from "@yunoo/shared/botLook";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";

import { useNewBotSpace } from "../../new-design/spaces/new-bot-space";
import { useEnvironmentBots } from "../../state/bot-directory";
import { botLookPartsOf, lookWithin } from "../../state/bot-look.logic";
import { useEnvironmentServerConfig } from "../../state/entities";
import { useBotCreationOptions, useBotGroups, useCreateBot } from "../../state/new-bot";
import {
  afterCreationTry,
  afterEnvironmentChoice,
  creationNotice,
  NO_CREATION_TRIES,
  resolveCreationEnvironmentId,
} from "../../state/new-bot.logic";
import { useSpaceView } from "../../state/spaces";
import { useConjunction } from "../automations/automationText";
import { useDiscardGuard } from "./useDiscardGuard";

/** The face the screen opens on: only its accessory is drawn at random. */
const firstLook = (): BotLook => ({
  shape: "round",
  color: YUNOO_COLORS[4],
  accessory: RANDOM_BOT_ACCESSORIES[Math.floor(Math.random() * RANDOM_BOT_ACCESSORIES.length)]!,
});

/** What a new bot will be, and its creation, whichever design draws the screen. */
export function useNewBotForm(requestedEnvironmentId: EnvironmentId | null) {
  const gt = useGT();
  const conjunction = useConjunction();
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
      ) ?? requestedEnvironmentId,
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
  const dirty =
    !created &&
    (trimmedName !== "" || role.trim() !== "" || picked !== null || tries.unanswered.length > 0);
  const leave = useDiscardGuard({
    dirty,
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

  return {
    name,
    setName,
    role,
    setRole,
    trimmedName,
    look,
    changeLook: (part: Partial<BotLook>) => setPicked((before) => ({ ...before, ...part })),
    parts,
    team,
    options,
    environment,
    environmentId,
    chooseEnvironment: (id: string) => {
      const next = options.find((option) => option.environmentId === id);
      if (next === undefined || next.environmentId === environmentId) return;
      setChosenEnvironmentId(next.environmentId);
      setTries(afterEnvironmentChoice);
      setGroupId(null);
    },
    /** The spaces of the environment; null while there is nothing to choose. */
    space: space.choice,
    chooseSpace: (id: string) => {
      space.choice?.choose(id);
      setGroupId(null);
    },
    groups,
    group,
    chooseGroup: (id: string) => setGroupId(groups.find((entry) => entry.id === id)?.id ?? null),
    busy,
    created,
    dirty,
    /** A try got no answer, so the bot may be on that machine already. */
    mayExist: tries.unanswered.length > 0,
    error,
    canSubmit: environment?.canCreate === true && config !== null && !created,
    submit: () => void submit(),
  };
}
