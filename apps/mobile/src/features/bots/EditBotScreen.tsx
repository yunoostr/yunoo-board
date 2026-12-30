import { type StaticScreenProps, useNavigation } from "@react-navigation/native";
import { BotId, EnvironmentId } from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { BotFace } from "../../components/BotFace";
import { Bouille } from "../../components/Bouille";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { FullSheet } from "../../components/ui/FullSheet";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { useBotLookup } from "../../state/bot-directory";
import type { BotLookup, DirectoryBot } from "../../state/bot-directory.logic";
import { BotComposer, COMPOSED_FACE_SIZE } from "./BotComposer";
import { useEditBotForm, useMissingBotText } from "./useEditBotForm";

export type EditBotParams = { readonly environmentId: string; readonly botId: string };

function EditBot({ entry }: { readonly entry: DirectoryBot }) {
  const gt = useGT();
  const navigation = useNavigation();
  const form = useEditBotForm(entry);
  return (
    <BotComposer
      title={gt`Edit the bot`}
      face={
        form.keepsPhoto ? (
          <BotFace
            environmentId={entry.environmentId}
            bot={entry.bot}
            mood="idle"
            size={COMPOSED_FACE_SIZE}
          />
        ) : (
          <Bouille {...form.look} state="idle" size={COMPOSED_FACE_SIZE} tappable />
        )
      }
      name={form.name}
      role={form.role}
      onNameChange={form.setName}
      onRoleChange={form.setRole}
      look={form.look}
      worn={!form.keepsPhoto}
      {...(form.lookNote === null ? {} : { lookNote: form.lookNote })}
      parts={form.parts}
      team={form.team}
      onLookChange={form.changeLook}
      locked={form.saving}
      error={form.error}
      submit={{
        label: gt`Save`,
        onPress: form.submit,
        disabled: !form.canSubmit,
        loading: form.saving,
      }}
      dismissLabel={gt`Cancel`}
      onDismiss={() => navigation.goBack()}
    />
  );
}

function MissingBot(props: { readonly lookup: Exclude<BotLookup, { status: "found" }> }) {
  const gt = useGT();
  const navigation = useNavigation();
  const text = useMissingBotText(props.lookup);
  return (
    <FullSheet
      header={<SheetHeader title={gt`Edit the bot`} onClose={() => navigation.goBack()} />}
    >
      <View className="items-center py-10">
        {text === null ? (
          <AppActivityIndicator colorClassName="accent-icon-muted" />
        ) : (
          <Text className="text-center text-base text-foreground-muted">{text}</Text>
        )}
      </View>
    </FullSheet>
  );
}

/** Edits a bot from its page: its name, its role and its face, and nothing else of it. */
export function EditBotScreen({ route }: StaticScreenProps<EditBotParams>) {
  const lookup = useBotLookup(
    EnvironmentId.make(route.params.environmentId),
    BotId.make(route.params.botId),
  );
  return lookup.status === "found" ? (
    <EditBot entry={lookup.entry} />
  ) : (
    <MissingBot lookup={lookup} />
  );
}
