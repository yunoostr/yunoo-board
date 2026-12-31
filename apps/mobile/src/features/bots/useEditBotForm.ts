import { useAtomValue } from "@effect/atom-react";
import type { BotLook } from "@yunoo/shared/botLook";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";

import { useEnvironmentBots } from "../../state/bot-directory";
import type { BotLookup, DirectoryBot } from "../../state/bot-directory.logic";
import { type BotEditDraft, botLookPartsOf, editedBot } from "../../state/bot-look.logic";
import { botEnvironment } from "../../state/bots";
import { useSaveBotEdit } from "../../state/edit-bot";
import { afterEditTry, NO_EDIT_TRIES } from "../../state/edit-bot.logic";
import { useEnvironmentServerConfig } from "../../state/entities";
import { useDiscardGuard } from "./useDiscardGuard";

/**
 * Only what the person changes is held here, over the bot as it is now: what another device
 * changes meanwhile shows, and stays when it was not changed here too.
 */
export function useEditBotForm(entry: DirectoryBot) {
  const gt = useGT();
  const { bot, environmentId } = entry;
  const save = useSaveBotEdit(environmentId, bot.id);
  const canEdit = useAtomValue(botEnvironment.setPicture.permissionAtom(environmentId));
  const config = useEnvironmentServerConfig(environmentId);
  const parts = botLookPartsOf(config?.environment ?? null);
  const team = useEnvironmentBots(environmentId).filter((other) => other.id !== bot.id);
  const [draft, setDraft] = useState<BotEditDraft>({ look: null });
  const [saving, setSaving] = useState(false);
  const [tries, setTries] = useState(NO_EDIT_TRIES);
  // Two touches can arrive before the render that disables the button.
  const running = useRef(false);
  const { name, role, look, keepsPhoto, edit } = editedBot(bot, draft, parts);
  const leave = useDiscardGuard({
    dirty: edit !== null,
    busy: saving,
    title: gt`Discard changes?`,
    message: tries.unanswered
      ? gt`Your last changes may already be saved.`
      : gt`What you have not saved is lost.`,
  });

  const change = (part: Partial<BotEditDraft>) => {
    setTries((before) => ({ ...before, notice: null }));
    setDraft((before) => ({ ...before, ...part }));
  };
  const submit = async () => {
    if (edit === null || running.current) return;
    running.current = true;
    setSaving(true);
    setTries((before) => ({ ...before, notice: null }));
    // A call that throws tells nothing of what the server did.
    const outcome = await save(edit).catch(
      () => ({ status: "failed", refused: false, profileSaved: false }) as const,
    );
    running.current = false;
    setSaving(false);
    if (outcome.status === "saved") leave();
    else setTries((before) => afterEditTry(before, edit, outcome));
  };

  const error =
    tries.notice === null
      ? entry.offline
        ? gt`${{ machine: entry.environmentLabel }} is not answering.`
        : null
      : {
          refused: gt`Could not save. Nothing changed.`,
          "refused-after-change": gt`Could not save this time. An earlier try may have changed the bot: check it before you try again.`,
          unanswered: gt`No confirmation: your changes may not be saved. Check the bot before you try again.`,
          "face-refused": gt`The name and the role are saved, but not the face.`,
          "face-unanswered": gt`The name and the role are saved. The face may not be: check the bot before you try again.`,
        }[tries.notice];

  return {
    name,
    setName: (next: string) => change({ name: next }),
    role,
    setRole: (next: string) => change({ role: next }),
    look,
    changeLook: (part: Partial<BotLook>) => change({ look: { ...draft.look, ...part } }),
    keepsPhoto,
    /** What becomes of the bot's photo; null for a drawn face. */
    lookNote:
      bot.picture.kind !== "image"
        ? null
        : keepsPhoto
          ? gt`Its photo stays until you pick a drawn face.`
          : gt`Saving replaces its photo with this face.`,
    parts,
    team,
    saving,
    dirty: edit !== null,
    error,
    canSubmit: edit !== null && name.trim() !== "" && canEdit && !entry.offline && config !== null,
    submit: () => void submit(),
  };
}

/** Why there is no bot to edit; null while it may still arrive. */
export function useMissingBotText(lookup: Exclude<BotLookup, { status: "found" }>): string | null {
  const gt = useGT();
  switch (lookup.status) {
    case "loading":
      return null;
    case "unreachable":
      return gt`${{ machine: lookup.label }} is not answering.`;
    case "disabled":
      return gt`This environment is disabled.`;
    default:
      return gt`This bot no longer exists.`;
  }
}
