import { type StaticScreenProps, useNavigation } from "@react-navigation/native";
import type { EnvironmentId } from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { Bouille } from "../../components/Bouille";
import { AppText as Text } from "../../components/ui/AppText";
import { BotComposer, COMPOSED_FACE_SIZE } from "./BotComposer";
import { SheetPickerRow } from "./SheetPickerRow";
import { useNewBotForm } from "./useNewBotForm";

export type NewBotParams = {
  /** The environment the Bots tab shows; absent for all of them. */
  readonly environmentId?: EnvironmentId;
};

const NO_GROUP = "";

export function NewBotScreen({ route }: StaticScreenProps<NewBotParams | undefined>) {
  const gt = useGT();
  const navigation = useNavigation();
  const form = useNewBotForm(route.params?.environmentId ?? null);
  const { busy, created, environment, environmentId, group, groups, look, options } = form;
  const { trimmedName } = form;

  return (
    <BotComposer
      title={gt`New bot`}
      face={<Bouille {...look} state="idle" size={COMPOSED_FACE_SIZE} tappable />}
      name={form.name}
      role={form.role}
      onNameChange={form.setName}
      onRoleChange={form.setRole}
      look={look}
      worn
      parts={form.parts}
      team={form.team}
      onLookChange={form.changeLook}
      locked={busy || created}
      error={form.error}
      submit={{
        label: trimmedName === "" ? gt`Create the bot` : gt`Create ${{ name: trimmedName }}`,
        onPress: form.submit,
        disabled: !form.canSubmit,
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
          onSelect={form.chooseEnvironment}
        />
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
          onSelect={form.chooseGroup}
        />
      </View>
      <Text className="px-4 text-center text-base text-foreground-muted">
        {gt`Model, instructions and skills: the default settings. You change them from the desktop.`}
      </Text>
    </BotComposer>
  );
}
