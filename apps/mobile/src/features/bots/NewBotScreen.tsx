import { useNavigation, usePreventRemove, type StaticScreenProps } from "@react-navigation/native";
import {
  type BotGroupId,
  type EnvironmentId,
  YUNOO_ACCESSORIES,
  YUNOO_COLORS,
  type YunooAccessory,
} from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { Pressable, type TextInputInstance, View } from "react-native";

import { Bouille } from "../../components/Bouille";
import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { FitSheet } from "../../components/ui/FitSheet";
import { Menu } from "../../components/ui/Menu";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { SymbolView } from "../../components/ui/AppSymbol";
import { cn } from "../../lib/cn";
import { useBotCreationOptions, useBotGroups, useCreateBot } from "../../state/new-bot";
import { resolveCreationEnvironmentId } from "../../state/new-bot.logic";

type NewBotParams = {
  /** The environment the Bots tab shows; absent for all of them. */
  readonly environmentId?: EnvironmentId;
};

const NO_GROUP = "";

function PickerRow(props: {
  readonly icon: "desktopcomputer" | "square.grid.2x2";
  readonly label: string;
  readonly value: string;
  readonly separated?: boolean;
  readonly actions: ReadonlyArray<{
    readonly id: string;
    readonly title: string;
    readonly state: "on" | "off";
    readonly attributes: { readonly disabled: boolean };
  }>;
  readonly disabled?: boolean;
  readonly onSelect: (id: string) => void;
}) {
  return (
    <Menu
      accessible
      accessibilityRole="button"
      accessibilityLabel={`${props.label}, ${props.value}`}
      title={props.label}
      actions={[...props.actions]}
      onPressAction={({ nativeEvent }) => props.onSelect(nativeEvent.event)}
    >
      <View
        className={cn(
          "min-h-14 flex-row items-center gap-3 px-4",
          props.separated && "border-t border-border-subtle",
          props.disabled && "opacity-45",
        )}
      >
        <SymbolView name={props.icon} size={20} tintColorClassName="accent-icon-muted" />
        <Text className="min-w-0 flex-1 text-base text-foreground" numberOfLines={1}>
          {props.label}
        </Text>
        <Text className="max-w-[50%] text-base text-foreground-muted" numberOfLines={1}>
          {props.value}
        </Text>
        <SymbolView name="chevron.right" size={14} tintColorClassName="accent-chevron" />
      </View>
    </Menu>
  );
}

export function NewBotScreen({ route }: StaticScreenProps<NewBotParams | undefined>) {
  const gt = useGT();
  const navigation = useNavigation();
  const createBot = useCreateBot();
  const options = useBotCreationOptions();
  const [name, setName] = useState("");
  const [role, setRole] = useState("");
  const [color, setColor] = useState<(typeof YUNOO_COLORS)[number]>(YUNOO_COLORS[4]);
  const [accessory, setAccessory] = useState<YunooAccessory>("magnifier");
  const [chosenEnvironmentId, setChosenEnvironmentId] = useState<EnvironmentId | null>(null);
  const [groupId, setGroupId] = useState<BotGroupId | null>(null);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Two touches can arrive before the render that disables the button.
  const running = useRef(false);
  const leaving = useRef(false);
  const roleInput = useRef<TextInputInstance>(null);
  const colorNames: Record<(typeof YUNOO_COLORS)[number], string> = {
    "#38a8f5": gt`Sky blue`,
    "#3fb8a1": gt`Teal`,
    "#f08a3c": gt`Orange`,
    "#e05a9c": gt`Pink`,
    "#8b5cf6": gt`Purple`,
    "#6cbf5c": gt`Green`,
    "#e5534b": gt`Red`,
    "#e9e4da": gt`Cream`,
  };
  const accessoryNames: Record<YunooAccessory, string> = {
    glasses: gt`Glasses`,
    headphones: gt`Headphones`,
    hardhat: gt`Hard hat`,
    magnifier: gt`Magnifier`,
    beret: gt`Beret`,
  };

  const environmentId = resolveCreationEnvironmentId(
    options,
    chosenEnvironmentId,
    route.params?.environmentId ?? null,
  );
  const environment = options.find((option) => option.environmentId === environmentId);
  const groups = useBotGroups(environmentId);
  const group = groups.find((entry) => entry.id === groupId) ?? null;
  const trimmedName = name.trim();
  const dirty = trimmedName !== "" || role.trim() !== "";
  const guarded = (dirty && !created) || busy;

  usePreventRemove(guarded, ({ data }) => {
    if (leaving.current || created) {
      navigation.dispatch(data.action);
      return;
    }
    if (busy) return;
    Dialog.confirm({
      title: gt`Discard this bot?`,
      message: gt`Nothing has been created yet.`,
      cancelText: gt`Keep editing`,
      confirmText: gt`Discard`,
      destructive: true,
      onConfirm: () => {
        leaving.current = true;
        navigation.dispatch(data.action);
      },
    });
  });

  const submit = async () => {
    if (running.current || environmentId === null || trimmedName === "") return;
    running.current = true;
    setBusy(true);
    setError(null);
    const outcome = await createBot({
      environmentId,
      name: trimmedName,
      role: role.trim(),
      picture: { kind: "yunoo", color, accessory },
      group: group === null ? null : { id: group.id, name: group.name },
    });
    setBusy(false);
    switch (outcome.status) {
      case "created":
        leaving.current = true;
        navigation.goBack();
        return;
      case "unplaced":
        // The bot exists now: running stays set so another touch cannot create a copy.
        setCreated(true);
        setError(
          gt`The bot is created, but couldn't be placed in ${{ group: outcome.groupName }}.`,
        );
        return;
      case "failed":
        running.current = false;
        setError(outcome.message ?? gt`Could not create the bot.`);
        return;
    }
  };

  return (
    <FitSheet
      avoidsKeyboard
      header={
        <SheetHeader
          title={gt`New bot`}
          onCancel={() => navigation.goBack()}
          accessibilityLabel={created ? gt`Done` : undefined}
          dismissDisabled={busy}
          confirm={{
            label: gt`Create`,
            onPress: () => void submit(),
            disabled: trimmedName === "" || environmentId === null || created,
            loading: busy,
          }}
        />
      }
      keyboardShouldPersistTaps="handled"
      contentContainerClassName="gap-6 px-5 pt-2"
    >
      <View className="items-center py-2">
        <Bouille color={color} accessory={accessory} state="idle" size={96} />
      </View>
      <View
        className="overflow-hidden rounded-[20px] bg-grouped-card"
        pointerEvents={busy || created ? "none" : "auto"}
      >
        <View className="gap-0.5 px-4 pt-3 pb-2">
          <Text className="text-sm text-foreground-muted">{gt`Name`}</Text>
          <TextInput
            value={name}
            onChangeText={setName}
            maxLength={64}
            autoFocus
            accessibilityLabel={gt`Name`}
            returnKeyType="next"
            onSubmitEditing={() => roleInput.current?.focus()}
            className="min-h-8 border-0 bg-transparent p-0 text-lg"
          />
        </View>
        <View className="gap-0.5 border-t border-border-subtle px-4 pt-3 pb-2">
          <Text className="text-sm text-foreground-muted">{gt`Role`}</Text>
          <TextInput
            value={role}
            onChangeText={setRole}
            maxLength={120}
            ref={roleInput}
            accessibilityLabel={gt`Role`}
            returnKeyType="done"
            onSubmitEditing={() => void submit()}
            className="min-h-8 border-0 bg-transparent p-0 text-lg"
          />
        </View>
      </View>
      <View className="gap-3" pointerEvents={busy || created ? "none" : "auto"}>
        <Text className="text-lg text-foreground-muted">{gt`Color`}</Text>
        <View className="flex-row justify-between" accessibilityRole="radiogroup">
          {YUNOO_COLORS.map((value) => (
            <Pressable
              key={value}
              accessibilityRole="radio"
              accessibilityLabel={colorNames[value]}
              accessibilityState={{ checked: color === value }}
              hitSlop={4}
              onPress={() => setColor(value)}
              className={cn(
                "size-9 items-center justify-center rounded-full",
                color === value && "border-2 border-foreground",
              )}
              style={{ padding: 3 }}
            >
              <View className="size-full rounded-full" style={{ backgroundColor: value }} />
            </Pressable>
          ))}
        </View>
      </View>
      <View className="gap-3" pointerEvents={busy || created ? "none" : "auto"}>
        <Text className="text-lg text-foreground-muted">{gt`Accessory`}</Text>
        <View className="flex-row justify-between" accessibilityRole="radiogroup">
          {YUNOO_ACCESSORIES.map((value) => (
            <Pressable
              key={value}
              accessibilityRole="radio"
              accessibilityLabel={accessoryNames[value]}
              accessibilityState={{ checked: accessory === value }}
              onPress={() => setAccessory(value)}
              className={cn(
                "h-16 w-[17.5%] items-center justify-center rounded-2xl border-2 bg-grouped-card",
                accessory === value ? "border-primary-text" : "border-transparent",
              )}
            >
              <Bouille color={color} accessory={value} state="idle" size={40} />
            </Pressable>
          ))}
        </View>
      </View>
      <View
        className="overflow-hidden rounded-[20px] bg-grouped-card"
        pointerEvents={busy || created ? "none" : "auto"}
      >
        <PickerRow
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
            setGroupId(null);
          }}
        />
        <PickerRow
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
      {error === null ? null : (
        <Text selectable accessibilityRole="alert" className="text-sm text-danger-foreground">
          {error}
        </Text>
      )}
      <Text className="px-4 text-center text-base text-foreground-muted">
        {gt`Model, instructions and skills: the default settings. You change them from the desktop.`}
      </Text>
    </FitSheet>
  );
}
