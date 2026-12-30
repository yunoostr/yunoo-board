import { type StaticScreenProps, useNavigation } from "@react-navigation/native";
import { BotId, EnvironmentId } from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import { Keyboard, View } from "react-native";

import { BotFace } from "../../components/BotFace";
import { Bouille } from "../../components/Bouille";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import type { EditBotParams } from "../../features/bots/EditBotScreen";
import { useEditBotForm, useMissingBotText } from "../../features/bots/useEditBotForm";
import { useBotLookup } from "../../state/bot-directory";
import type { BotLookup, DirectoryBot } from "../../state/bot-directory.logic";
import { NdEmptyState } from "../NdEmptyState";
import { NdPill } from "../NdPill";
import { BotFormPage } from "./BotFormPage";

function EditBotForm({ entry }: { readonly entry: DirectoryBot }) {
  const gt = useGT();
  const navigation = useNavigation();
  const form = useEditBotForm(entry);
  return (
    <BotFormPage
      title={gt`Edit the bot`}
      renderFace={(size) =>
        form.keepsPhoto ? (
          <BotFace environmentId={entry.environmentId} bot={entry.bot} mood="idle" size={size} />
        ) : (
          <Bouille {...form.look} state="idle" size={size} tappable />
        )
      }
      name={form.name}
      role={form.role}
      onNameChange={form.setName}
      onRoleChange={form.setRole}
      look={form.look}
      worn={!form.keepsPhoto}
      lookNote={form.lookNote}
      parts={form.parts}
      team={form.team}
      onLookChange={form.changeLook}
      locked={form.saving}
      guarded={form.dirty || form.saving}
      onBack={() => navigation.goBack()}
      error={form.error}
      actions={
        <NdPill
          strong
          className="flex-1"
          label={gt`Save`}
          busy={form.saving}
          disabled={!form.canSubmit}
          onPress={() => {
            Keyboard.dismiss();
            form.submit();
          }}
        />
      }
    />
  );
}

function MissingBot(props: { readonly lookup: Exclude<BotLookup, { status: "found" }> }) {
  const gt = useGT();
  const navigation = useNavigation();
  const text = useMissingBotText(props.lookup);
  return (
    <View className="flex-1 bg-nd-canvas">
      <AppBar title={gt`Edit the bot`} onBack={() => navigation.goBack()} />
      {text === null ? (
        <View className="flex-1 justify-center">
          <AppActivityIndicator colorClassName="accent-nd-muted" />
        </View>
      ) : (
        <NdEmptyState>{text}</NdEmptyState>
      )}
    </View>
  );
}

/** Changes a bot's name, role and face in the new design. */
export function EditBotPage({ route }: StaticScreenProps<EditBotParams>) {
  const lookup = useBotLookup(
    EnvironmentId.make(route.params.environmentId),
    BotId.make(route.params.botId),
  );
  return lookup.status === "found" ? (
    <EditBotForm entry={lookup.entry} />
  ) : (
    <MissingBot lookup={lookup} />
  );
}
