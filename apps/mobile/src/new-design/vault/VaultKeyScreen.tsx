import { StackActions, type StaticScreenProps, useNavigation } from "@react-navigation/native";
import {
  BOT_SECRET_DESCRIPTION_MAX_CHARS,
  type BotId,
  type BotSecret,
  BotSecretId,
  EnvironmentId,
} from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import { type ReactNode, useRef, useState } from "react";
import { Keyboard, Platform, Pressable, type TextInputInstance, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { AppTextInput } from "../../components/ui/AppText";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { SecretTextInput } from "../../components/ui/SecretTextInput";
import type { SecretTextInputHandle } from "../../components/ui/SecretTextInput.types";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { useFieldInView } from "../../components/ui/useFieldInView";
import { useDiscardGuard } from "../../features/bots/useDiscardGuard";
import { cn } from "../../lib/cn";
import { useVaultMachine, type VaultMachine } from "../../state/botSecrets";
import { BotAccessRow, Note, UnreadableBotRow } from "../atelier/AtelierParts";
import { useMachineBots } from "../atelier/useAtelier";
import { ND } from "../metrics";
import { NdEmptyState } from "../NdEmptyState";
import { NdPageActions, NdPill } from "../NdPill";
import { NdRow, NdSectionTitle } from "../NdRow";
import { NdText, useNewDesignTextStyle } from "../NdText";
import { RowFormSurface } from "../rows/RowFormSurface";
import { showSpaceNotice } from "../spaces/space-notice";
import { type KeyField, useKeyForm } from "./useKeyForm";
import { chosenHolders, isForAll, NEW_KEY } from "./vault.logic";
import { MissingKeys } from "./VaultParts";

type VaultKeyParams = {
  readonly environmentId: string;
  /** The key to change; a new one when absent. */
  readonly secretId?: string;
};

const FIELD = "min-h-[48px] rounded-full pl-[20px]";
const KEPT_VALUE = "••••••••••••";

function FieldNote(props: { readonly error?: boolean; readonly children: string }) {
  return (
    <NdText
      size="note"
      accessibilityRole={props.error ? "alert" : undefined}
      accessibilityLiveRegion={props.error ? "polite" : undefined}
      className={props.error ? "text-nd-negative" : "text-nd-muted"}
      style={{ paddingHorizontal: ND.gutter - ND.bubbleGutter }}
    >
      {props.children}
    </NdText>
  );
}

/** Who gets the key: every bot, or those switched on. */
function KeyAccess(props: {
  readonly environmentId: EnvironmentId;
  readonly form: ReturnType<typeof useKeyForm>;
  readonly machineBots: ReturnType<typeof useMachineBots>;
}) {
  const gt = useGT();
  const { environmentId, form, machineBots } = props;
  const { bots } = machineBots;
  const { edits, secret } = form;
  const key = secret ?? NEW_KEY;
  const all = isForAll(key, edits);
  const chosen = new Set(chosenHolders(key, edits, bots).map(({ id }) => id));
  const had = key.access.type === "some" ? key.access.bots.map(({ id }) => id) : [];
  // A bot that cannot be read has no place in the owner's order, and comes last.
  const unknown = had.filter((id) => !bots.some((bot) => bot.id === id));
  // Under another name, its provider no longer sets the same one.
  const overridden = edits.name === null ? (secret?.overriddenFor ?? []) : [];
  const usesProvider = (bot: string) => gt`${{ bot }} uses the one set on its provider instead.`;
  const unreadable = gt`Its file cannot be read: no access until it is repaired`;
  const change = (id: BotId, has: boolean) =>
    form.edit({ bots: new Map([...edits.bots, [id, has]]) });
  return (
    <>
      <NdSectionTitle>{gt`Who can use it`}</NdSectionTitle>
      <Note>
        {all
          ? gt`Yunoo gives the key to all your bots, now and later. They can read it.`
          : chosen.size === 0
            ? gt`No bot gets the key. It stays in the vault.`
            : gt`Yunoo gives the key to these bots, and they can read it.`}
      </Note>
      <NdRow
        title={gt`All bots`}
        trailing={
          <ThemedSwitch
            accessibilityLabel={gt`All bots`}
            value={all}
            disabled={form.busy}
            onValueChange={(next) => form.edit({ all: next })}
          />
        }
      />
      {all ? (
        bots
          .filter(({ id }) => overridden.includes(id))
          .map((bot) => <Note key={bot.id}>{usesProvider(bot.name)}</Note>)
      ) : !machineBots.loaded ? (
        machineBots.error === null ? (
          <View className="items-center" style={{ paddingVertical: 20 }}>
            <AppActivityIndicator colorClassName="accent-nd-muted" />
          </View>
        ) : (
          <Note tone="error">{gt`The server did not send its bots.`}</Note>
        )
      ) : (
        <>
          {bots.map((bot) => {
            const isUnreadable = bot.settingsNotice !== undefined;
            return (
              <BotAccessRow
                key={bot.id}
                environmentId={environmentId}
                bot={bot}
                has={chosen.has(bot.id)}
                {...(isUnreadable
                  ? had.includes(bot.id)
                    ? { note: unreadable }
                    : { locked: unreadable }
                  : chosen.has(bot.id) && overridden.includes(bot.id)
                    ? { note: usesProvider(bot.name) }
                    : {})}
                disabled={form.busy}
                onChange={(has) => change(bot.id, has)}
              />
            );
          })}
          {unknown.map((id) => (
            <UnreadableBotRow
              key={id}
              id={id}
              note={unreadable}
              has={chosen.has(id)}
              disabled={form.busy}
              onChange={(has) => change(id, has)}
            />
          ))}
          {bots.length + unknown.length === 0 ? <Note>{gt`You have no bot yet.`}</Note> : null}
        </>
      )}
    </>
  );
}

function KeyForm(props: {
  readonly environmentId: EnvironmentId;
  readonly machine: VaultMachine | null;
  readonly opened: BotSecret | null;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const { environmentId, machine, opened } = props;
  const machineBots = useMachineBots(environmentId);
  const nameInput = useRef<TextInputInstance>(null);
  const valueInput = useRef<SecretTextInputHandle>(null);
  const purposeInput = useRef<TextInputInstance>(null);
  const nameStyle = useNewDesignTextStyle("secondary");
  const purposeStyle = useNewDesignTextStyle("body");
  const { scroll, ...inView } = useFieldInView<KeyField>();
  const live =
    opened !== null && machine?.kind === "listed"
      ? (machine.secrets.find(({ id }) => id === opened.id) ?? null)
      : null;
  const form = useKeyForm({
    environmentId,
    opened,
    live,
    bots: machineBots.bots,
    onProblem: (field) => (field === "name" ? nameInput : valueInput).current?.focus(),
  });
  const { busy, problem, secret } = form;
  const leave = useDiscardGuard({
    dirty: form.isDirty,
    busy,
    title: opened === null ? gt`Discard this key?` : gt`Discard your changes?`,
    message: gt`Nothing has been saved yet.`,
  });
  const done = (message: string) => {
    showSpaceNotice({ message });
    leave();
  };

  const isThere = machine?.kind === "listed" && machine.canChange;
  // While it is deleted here, the list loses it before the page closes.
  const isGone = opened !== null && machine?.kind === "listed" && live === null && !busy;
  const canChange = isThere && !isGone && !busy;
  const whyNot = () => {
    if (isGone) return gt`This key no longer exists.`;
    switch (machine?.kind) {
      case undefined:
      case "away":
        return gt`Not connected. You can save once it is back.`;
      case "loading":
        return gt`Loading keys`;
      case "failed":
        return gt`This server cannot read its keys right now.`;
      case "outdated":
        return gt`This server needs an update to keep keys.`;
      case "denied":
        return gt`This device is not allowed to see the keys of your bots.`;
      case "listed":
        return machine?.canChange === false
          ? gt`This phone can see the keys of this server, not change them.`
          : null;
    }
  };
  const note = whyNot();

  const field = (name: KeyField, label: string, input: ReactNode, under?: ReactNode) => (
    <View
      style={{ gap: 7, paddingHorizontal: ND.bubbleGutter }}
      onLayout={(event) => inView.onField(name, event.nativeEvent.layout)}
    >
      <NdText
        size="secondary"
        className="text-nd-faint"
        style={{ paddingHorizontal: ND.gutter - ND.bubbleGutter }}
        accessibilityElementsHidden
        importantForAccessibility="no"
      >
        {label}
      </NdText>
      {input}
      {problem?.field === name ? (
        <View>
          <FieldNote error>{problem.text}</FieldNote>
          {problem.takenBy === undefined ? null : (
            <Pressable
              accessibilityRole="button"
              onPress={() =>
                navigation.dispatch(
                  // Over this page, which keeps what is typed.
                  StackActions.push("SettingsVaultKey", {
                    environmentId,
                    secretId: problem.takenBy,
                  }),
                )
              }
              className="justify-center self-start active:opacity-55"
              style={{
                minHeight: ND.touch,
                paddingHorizontal: ND.gutter - ND.bubbleGutter,
              }}
            >
              <NdText size="secondary" weight="medium" className="underline">
                {gt`Edit that key`}
              </NdText>
            </Pressable>
          )}
        </View>
      ) : (
        under
      )}
    </View>
  );

  const nameLabel = gt({ context: "label, the name of a key" })`Name`;
  const valueLabel = gt({ context: "label, the secret value of a key" })`Value`;
  const purposeLabel = gt`What it is for (optional)`;
  return (
    <View className="flex-1 bg-nd-canvas">
      <AppBar
        title={opened === null ? gt`Add a key` : gt`Edit key`}
        onBack={() => navigation.goBack()}
        guardBack={form.isDirty || busy}
      />
      <RowFormSurface>
        <KeyboardAvoidingView automaticOffset behavior="padding" className="flex-1">
          <ScreenScrollView
            ref={scroll}
            className="flex-1 bg-nd-canvas"
            contentInsetAdjustmentBehavior="automatic"
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            showsVerticalScrollIndicator={false}
            scrollEventThrottle={16}
            onScroll={(event) => inView.onScroll(event.nativeEvent.contentOffset.y)}
            onLayout={(event) => inView.onHeight(event.nativeEvent.layout.height)}
            contentContainerStyle={{ paddingTop: 8, paddingBottom: 16 }}
          >
            <View
              style={{ gap: 15 }}
              pointerEvents={busy ? "none" : "auto"}
              onLayout={(event) => inView.onBlock(event.nativeEvent.layout.y)}
            >
              {field(
                "name",
                nameLabel,
                <AppTextInput
                  ref={nameInput}
                  className={cn(FIELD, "font-mono")}
                  style={nameStyle}
                  value={form.name}
                  onChangeText={form.typeName}
                  editable={!busy}
                  accessibilityLabel={nameLabel}
                  autoCapitalize="characters"
                  autoCorrect={false}
                  autoComplete="off"
                  spellCheck={false}
                  // Without suggestions: a keyboard that composes words repeats letters when the
                  // text it wrote is changed under it.
                  keyboardType={Platform.OS === "android" ? "visible-password" : "ascii-capable"}
                  returnKeyType="next"
                  submitBehavior="submit"
                  onSubmitEditing={() => valueInput.current?.focus()}
                  onFocus={() => inView.onFocus("name")}
                  onBlur={() => inView.onBlur("name")}
                />,
              )}
              {field(
                "value",
                valueLabel,
                <SecretTextInput
                  frameClassName={FIELD}
                  accessibilityLabel={valueLabel}
                  placeholder={secret?.value === "kept" ? KEPT_VALUE : ""}
                  value={form.value}
                  onChangeText={form.typeValue}
                  onSubmitEditing={() => purposeInput.current?.focus()}
                  editable={!busy}
                  returnKeyType="next"
                  onFocus={() => inView.onFocus("value")}
                  onBlur={() => inView.onBlur("value")}
                  onMount={(handle) => {
                    valueInput.current = handle;
                  }}
                />,
                secret === null ? null : (
                  <View>
                    {secret.value === "kept" ? (
                      <>
                        <FieldNote>{gt`Stored secret, enter a new value to replace`}</FieldNote>
                        <FieldNote>
                          {gt`A new value counts from each bot's next message.`}
                        </FieldNote>
                      </>
                    ) : (
                      <FieldNote
                        error
                      >{gt`No bot gets this key until you enter its value again.`}</FieldNote>
                    )}
                  </View>
                ),
              )}
              {field(
                "purpose",
                purposeLabel,
                <AppTextInput
                  ref={purposeInput}
                  className={FIELD}
                  style={purposeStyle}
                  value={form.purpose}
                  onChangeText={(purpose) => form.edit({ purpose })}
                  maxLength={BOT_SECRET_DESCRIPTION_MAX_CHARS}
                  editable={!busy}
                  accessibilityLabel={purposeLabel}
                  placeholder={gt`For example: generate images`}
                  returnKeyType="done"
                  onFocus={() => inView.onFocus("purpose")}
                  onBlur={() => inView.onBlur("purpose")}
                />,
              )}
            </View>
            <KeyAccess environmentId={environmentId} form={form} machineBots={machineBots} />
            {secret === null ? null : (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled: !canChange }}
                disabled={!canChange}
                onPress={() => void form.erase(secret, done)}
                className="justify-center self-start active:opacity-55 disabled:opacity-40"
                style={{ minHeight: ND.row, marginTop: 16, paddingHorizontal: ND.gutter }}
              >
                <NdText className="text-nd-negative">{gt`Delete key`}</NdText>
              </Pressable>
            )}
          </ScreenScrollView>
          <NdPageActions note={note}>
            <NdPill
              strong
              className="flex-1"
              label={opened === null ? gt`Add key` : gt`Save`}
              busy={busy}
              disabled={!busy && (!canChange || !form.isComplete)}
              onPress={() => {
                Keyboard.dismiss();
                void form.submit(done);
              }}
            />
          </NdPageActions>
        </KeyboardAvoidingView>
      </RowFormSurface>
    </View>
  );
}

/** Adds a key to the vault of a machine, or changes one: its value is never shown again. */
export function VaultKeyScreen({ route }: StaticScreenProps<VaultKeyParams>) {
  const gt = useGT();
  const navigation = useNavigation();
  const environmentId = EnvironmentId.make(route.params.environmentId);
  const secretId =
    route.params.secretId === undefined ? null : BotSecretId.make(route.params.secretId);
  const machine = useVaultMachine(environmentId);
  const secret =
    secretId !== null && machine?.kind === "listed"
      ? (machine.secrets.find(({ id }) => id === secretId) ?? null)
      : null;
  // Once it opened, a key stays on its page: its server can go away while it is changed.
  const [opened, setOpened] = useState(secret);
  if (opened === null && secret !== null) setOpened(secret);
  if (secretId === null || opened !== null) {
    return <KeyForm environmentId={environmentId} machine={machine} opened={opened} />;
  }
  return (
    <View className="flex-1 bg-nd-canvas">
      <AppBar title={gt`Edit key`} onBack={() => navigation.goBack()} />
      {machine === null || machine.kind === "listed" ? (
        <NdEmptyState>{gt`This key no longer exists.`}</NdEmptyState>
      ) : (
        <ScreenScrollView
          className="flex-1 bg-nd-canvas"
          contentInsetAdjustmentBehavior="automatic"
        >
          <MissingKeys machine={machine} />
        </ScreenScrollView>
      )}
    </View>
  );
}
