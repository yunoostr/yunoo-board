import { useIsFocused, useNavigation } from "@react-navigation/native";
import type { BotSecret } from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { AppBar } from "../../components/ui/AppBar";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { useSettingsPageBack } from "../../features/settings/useSettingsPageBack";
import { useVaultMachines, type VaultMachine } from "../../state/botSecrets";
import { BotFaces, Note } from "../atelier/AtelierParts";
import { useMachineBots } from "../atelier/useAtelier";
import { ND } from "../metrics";
import { NdIcon } from "../NdIcon";
import { NdPill } from "../NdPill";
import { NdRow, NdSectionTitle } from "../NdRow";
import { NdText } from "../NdText";
import { SpaceNoticeSlot } from "../spaces/SpaceNoticeSlot";
import { useLargeText } from "../useLargeText";
import { MissingKeys } from "./VaultParts";

type ListedMachine = Extract<VaultMachine, { readonly kind: "listed" }>;
type MachineBots = ReturnType<typeof useMachineBots>["bots"];

function KeyRow(props: {
  readonly machine: ListedMachine;
  readonly secret: BotSecret;
  readonly bots: MachineBots;
  /** The bots are here: until then, no count of them is drawn. */
  readonly botsLoaded: boolean;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const large = useLargeText();
  const { bots, machine, secret } = props;
  const { access, description } = secret;
  const { environmentId } = machine;
  const holders = access.type === "some" ? access.bots : [];
  const known = bots.filter((bot) => holders.some(({ id }) => id === bot.id));
  const unreadable = holders.flatMap(({ id }) => (bots.some((bot) => bot.id === id) ? [] : [id]));
  const who =
    access.type === "all" ? gt`All bots` : access.type === "none" ? gt`No bot` : undefined;
  const isKept = secret.value === "kept";
  const line = isKept ? description : gt`No bot gets this key until you enter its value again.`;
  return (
    <NdRow
      tall
      code
      titleLines={1}
      title={secret.name}
      {...(line === ""
        ? {}
        : {
            subtitle: (
              <NdText
                size="secondary"
                numberOfLines={large || !isKept ? 3 : 1}
                className={isKept ? "text-nd-muted" : "text-nd-negative"}
              >
                {line}
              </NdText>
            ),
          })}
      trailing={
        who ??
        (props.botsLoaded ? (
          <BotFaces environmentId={environmentId} bots={known} unreadable={unreadable} />
        ) : undefined)
      }
      accessibilityLabel={[
        secret.name,
        line,
        ...(who === undefined ? [...known.map(({ name }) => name), ...unreadable] : [who]),
      ]
        .filter((part) => part !== "")
        .join(", ")}
      {...(machine.canChange
        ? {
            onPress: () =>
              navigation.navigate("SettingsVaultKey", { environmentId, secretId: secret.id }),
          }
        : {})}
    />
  );
}

/** A vault with nothing in it yet, on the only machine there is. */
function EmptyVault(props: { readonly onAdd: (() => void) | null }) {
  const gt = useGT();
  return (
    <View className="items-center" style={{ paddingHorizontal: ND.gutter, paddingTop: 96 }}>
      <NdIcon name="vault" size={32} tintColorClassName="accent-nd-muted" />
      <NdText weight="semibold" className="text-center" style={{ paddingTop: 16 }}>
        {gt`No keys yet`}
      </NdText>
      <NdText size="secondary" className="text-center text-nd-muted" style={{ paddingTop: 4 }}>
        {gt`Save a key once, then choose which bots get it.`}
      </NdText>
      {props.onAdd === null ? null : (
        <View style={{ paddingTop: 20 }}>
          <NdPill strong label={gt`Add key`} onPress={props.onAdd} />
        </View>
      )}
    </View>
  );
}

function MachineKeyRows(props: { readonly machine: ListedMachine }) {
  const { machine } = props;
  const { bots, loaded } = useMachineBots(machine.environmentId);
  return machine.secrets.map((secret) => (
    <KeyRow key={secret.id} machine={machine} secret={secret} bots={bots} botsLoaded={loaded} />
  ));
}

/** The keys the owner keeps for bots, machine by machine. */
export function VaultScreen() {
  const gt = useGT();
  const navigation = useNavigation();
  const back = useSettingsPageBack();
  const focused = useIsFocused();
  const machines = useVaultMachines();
  const only = machines.length === 1 ? machines[0]! : null;
  const addTo = ({ environmentId }: VaultMachine) =>
    navigation.navigate("SettingsVaultKey", { environmentId });
  const canAdd = (machine: VaultMachine): machine is ListedMachine =>
    machine.kind === "listed" && machine.canChange;
  const isEmpty = only?.kind === "listed" && only.secrets.length === 0;
  return (
    <View className="flex-1 bg-nd-canvas">
      <AppBar
        title={gt({ context: "where the keys given to bots are kept" })`Vault`}
        onBack={back}
        actions={
          only?.canChange && only.kind !== "outdated" && only.kind !== "denied"
            ? [
                {
                  accessibilityLabel: gt`Add a key`,
                  icon: "plus",
                  // It waits for the list rather than appear with it.
                  disabled: !canAdd(only),
                  onPress: () => addTo(only),
                },
              ]
            : []
        }
      />
      <ScreenScrollView
        className="flex-1 bg-nd-canvas"
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingTop: 8, paddingBottom: 24 }}
      >
        {isEmpty ? (
          <EmptyVault onAdd={canAdd(only) ? () => addTo(only) : null} />
        ) : (
          <Note>{gt`Save a key once, then choose which bots get it.`}</Note>
        )}
        {machines.map((machine) => (
          <View key={machine.environmentId}>
            {only === null ? <NdSectionTitle>{machine.label}</NdSectionTitle> : null}
            {machine.kind !== "listed" ? (
              <MissingKeys machine={machine} />
            ) : machine.secrets.length === 0 ? (
              only === null ? (
                <Note>{gt`No keys yet`}</Note>
              ) : null
            ) : (
              <MachineKeyRows machine={machine} />
            )}
            {machine.kind === "listed" && !machine.canChange ? (
              <Note>{gt`This phone can see the keys of this server, not change them.`}</Note>
            ) : null}
            {only === null && canAdd(machine) ? (
              <NdRow icon="plus" title={gt`Add a key`} onPress={() => addTo(machine)} />
            ) : null}
          </View>
        ))}
      </ScreenScrollView>
      <SpaceNoticeSlot visible={focused} />
    </View>
  );
}
