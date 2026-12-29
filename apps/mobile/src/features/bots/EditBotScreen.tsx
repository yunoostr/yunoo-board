import { useAtomValue } from "@effect/atom-react";
import { type StaticScreenProps, useNavigation } from "@react-navigation/native";
import { BotId, EnvironmentId } from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { View } from "react-native";

import { BotFace } from "../../components/BotFace";
import { Bouille } from "../../components/Bouille";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { FullSheet } from "../../components/ui/FullSheet";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { useBotLookup, useEnvironmentBots } from "../../state/bot-directory";
import type { DirectoryBot } from "../../state/bot-directory.logic";
import { type BotEditDraft, botLookPartsOf, editedBot } from "../../state/bot-look.logic";
import { botEnvironment } from "../../state/bots";
import { useSaveBotEdit } from "../../state/edit-bot";
import { afterEditTry, NO_EDIT_TRIES } from "../../state/edit-bot.logic";
import { useEnvironmentServerConfig } from "../../state/entities";
import { BotComposer, COMPOSED_FACE_SIZE } from "./BotComposer";
import { useDiscardGuard } from "./useDiscardGuard";

type EditBotParams = { readonly environmentId: string; readonly botId: string };

/**
 * Only what the person changes is held here, over the bot as it is now: what another device
 * changes meanwhile shows, and stays when it was not changed here too.
 */
function EditBot({ entry }: { readonly entry: DirectoryBot }) {
  const gt = useGT();
  const navigation = useNavigation();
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

  return (
    <BotComposer
      title={gt`Edit the bot`}
      face={
        keepsPhoto ? (
          <BotFace environmentId={environmentId} bot={bot} mood="idle" size={COMPOSED_FACE_SIZE} />
        ) : (
          <Bouille {...look} state="idle" size={COMPOSED_FACE_SIZE} tappable />
        )
      }
      name={name}
      role={role}
      onNameChange={(next) => change({ name: next })}
      onRoleChange={(next) => change({ role: next })}
      look={look}
      worn={!keepsPhoto}
      {...(bot.picture.kind === "image"
        ? {
            lookNote: keepsPhoto
              ? gt`Its photo stays until you pick a drawn face.`
              : gt`Saving replaces its photo with this face.`,
          }
        : {})}
      parts={parts}
      team={team}
      onLookChange={(part) => change({ look: { ...draft.look, ...part } })}
      locked={saving}
      error={error}
      submit={{
        label: gt`Save`,
        onPress: () => void submit(),
        disabled:
          edit === null || name.trim() === "" || !canEdit || entry.offline || config === null,
        loading: saving,
      }}
      dismissLabel={gt`Cancel`}
      onDismiss={() => navigation.goBack()}
    />
  );
}

/** Edits a bot from its page: its name, its role and its face, and nothing else of it. */
export function EditBotScreen({ route }: StaticScreenProps<EditBotParams>) {
  const gt = useGT();
  const navigation = useNavigation();
  const lookup = useBotLookup(
    EnvironmentId.make(route.params.environmentId),
    BotId.make(route.params.botId),
  );
  if (lookup.status === "found") return <EditBot entry={lookup.entry} />;
  return (
    <FullSheet
      header={<SheetHeader title={gt`Edit the bot`} onClose={() => navigation.goBack()} />}
    >
      <View className="items-center py-10">
        {lookup.status === "loading" ? (
          <AppActivityIndicator colorClassName="accent-icon-muted" />
        ) : (
          <Text className="text-center text-base text-foreground-muted">
            {lookup.status === "unreachable"
              ? gt`${{ machine: lookup.label }} is not answering.`
              : lookup.status === "disabled"
                ? gt`This environment is disabled.`
                : gt`This bot no longer exists.`}
          </Text>
        )}
      </View>
    </FullSheet>
  );
}
