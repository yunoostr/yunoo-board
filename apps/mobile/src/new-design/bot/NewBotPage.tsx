import { type StaticScreenProps, StackActions, useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { Keyboard, View } from "react-native";

import { Bouille } from "../../components/Bouille";
import type { AppSymbolName } from "../../components/ui/AppSymbol.android";
import { Menu } from "../../components/ui/Menu";
import type { MenuProps } from "../../components/ui/Menu.types";
import type { NewBotParams } from "../../features/bots/NewBotScreen";
import { useNewBotForm } from "../../features/bots/useNewBotForm";
import { ND } from "../metrics";
import { NdPill } from "../NdPill";
import { NdRow } from "../NdRow";
import { NdText } from "../NdText";
import { BotFormPage } from "./BotFormPage";

const NO_GROUP = "";

/** A row that says what is chosen, and opens the menu that changes it. */
function MenuRow(props: {
  readonly icon: AppSymbolName;
  readonly title: string;
  readonly value: string;
  readonly actions: MenuProps["actions"];
  readonly onSelect: (id: string) => void;
}) {
  return (
    <Menu
      accessible
      accessibilityRole="button"
      accessibilityLabel={`${props.title}, ${props.value}`}
      title={props.title}
      actions={props.actions}
      onPressAction={({ nativeEvent }) => props.onSelect(nativeEvent.event)}
    >
      <View>
        <NdRow icon={props.icon} title={props.title} trailing={props.value} />
      </View>
    </Menu>
  );
}

/** Makes a bot in the new design: the same form as today's sheet, as a page. */
export function NewBotPage({ route }: StaticScreenProps<NewBotParams | undefined>) {
  const gt = useGT();
  const navigation = useNavigation();
  const form = useNewBotForm(route.params?.environmentId ?? null);
  const { busy, created, environment, environmentId, group, groups, look, trimmedName } = form;
  // On another environment it is a first try again.
  const retries = form.mayExist && (busy || form.error !== null);
  const submit = () => {
    Keyboard.dismiss();
    form.submit();
  };
  return (
    <BotFormPage
      title={gt`New bot`}
      renderFace={(size) => <Bouille {...look} state="idle" size={size} tappable />}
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
      guarded={form.dirty || busy}
      onBack={() => navigation.goBack()}
      error={form.error}
      actions={
        created ? (
          <NdPill strong className="flex-1" label={gt`Done`} onPress={() => navigation.goBack()} />
        ) : (
          <>
            {retries ? (
              <NdPill
                className="flex-1"
                label={gt`See the team`}
                disabled={busy}
                // Over this page, which keeps what was typed for another try.
                onPress={() => navigation.dispatch(StackActions.push("ListTeam"))}
              />
            ) : null}
            <NdPill
              strong
              className="flex-1"
              label={
                retries
                  ? gt`Try again`
                  : trimmedName === ""
                    ? gt`Create the bot`
                    : gt`Create ${{ name: trimmedName }}`
              }
              busy={busy}
              disabled={!form.canSubmit || trimmedName === ""}
              onPress={submit}
            />
          </>
        )
      }
    >
      {form.space === null ? null : (
        <MenuRow
          icon="house"
          title={gt({ context: "a set of bots" })`Space`}
          value={form.space.value}
          actions={form.space.actions}
          onSelect={form.chooseSpace}
        />
      )}
      <MenuRow
        icon="folder"
        title={gt`Group`}
        value={group?.name ?? gt`No group`}
        actions={[
          { id: NO_GROUP, title: gt`No group`, state: group === null ? "on" : "off" },
          ...groups.map((entry) => ({
            id: entry.id,
            title: entry.name,
            state: entry.id === group?.id ? ("on" as const) : ("off" as const),
          })),
        ]}
        onSelect={form.chooseGroup}
      />
      <MenuRow
        icon="server.rack"
        title={gt`Environment`}
        value={environment?.label ?? gt`None connected`}
        actions={form.options.map((option) => ({
          id: option.environmentId,
          title: option.label,
          state: option.environmentId === environmentId ? ("on" as const) : ("off" as const),
          attributes: { disabled: !option.canCreate },
        }))}
        onSelect={form.chooseEnvironment}
      />
      <NdText
        size="caption"
        className="text-nd-muted"
        style={{ paddingHorizontal: ND.gutter, paddingTop: 4 }}
      >
        {gt`Model, instructions and skills: the default settings. You change them from the desktop.`}
      </NdText>
    </BotFormPage>
  );
}
