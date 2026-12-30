import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { automationsHeldText } from "@yunoo/client-runtime/state/automations";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import { type EnvironmentId, isManagedSettingPath } from "@yunoo/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { automationEnvironment, type EnvironmentAutomations } from "../../state/automations";
import { useEnvironmentServerConfig } from "../../state/entities";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";

/** What to say of a machine whose automations cannot be shown. */
export type UnlistedAutomations = Exclude<EnvironmentAutomations, { readonly kind: "listed" }>;

function OutdatedServer(props: {
  readonly machine: Extract<EnvironmentAutomations, { readonly kind: "outdated" }>;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const { environmentId, isOn, label } = props.machine;
  return (
    <View className="mx-5 my-2 gap-2 rounded-2xl border border-warning-border bg-warning p-4">
      <Text
        accessibilityRole="header"
        textRole="body"
        className="font-yunoo-medium text-warning-foreground"
      >
        {gt`Update Yunoo on ${{ environment: label }}`}
      </Text>
      <Text textRole="footnote" className="text-foreground">
        {isOn
          ? gt`This server is older than this app. Its automations keep running, but they cannot be shown here.`
          : gt`This server is older than this app. Its automations cannot be shown here.`}
      </Text>
      <Button
        size="compact"
        label={gt`See how`}
        onPress={() => navigation.navigate("SettingsEnvironmentDetail", { environmentId })}
      />
    </View>
  );
}

function TurnedOff(props: { readonly machine: UnlistedAutomations }) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId } = props.machine;
  const config = useEnvironmentServerConfig(environmentId);
  const policy = config?.managedPolicy;
  const isKeptOff = isManagedSettingPath(policy, "automationsEnabled");
  // An older server cannot say what goes on once they run again.
  const canSay = config?.environment.capabilities.automationsHeld === true && !isKeptOff;
  const held = useEnvironmentQuery(
    canSay ? automationEnvironment.held({ environmentId, input: {} }) : null,
  );
  const isReading = canSay && held.data === null && held.error === null;
  const mayTurnOn = useAtomValue(serverEnvironment.updateSettings.permissionAtom(environmentId));
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    reportFailure: false,
  });
  const [busy, setBusy] = useState(false);
  // Taken in the handler itself: a second tap can land before the busy state renders.
  const acting = useRef(false);
  const restart = async () => {
    if (acting.current) return;
    acting.current = true;
    setBusy(true);
    const result = await updateSettings({
      environmentId,
      input: { patch: { automationsEnabled: true } },
    });
    acting.current = false;
    setBusy(false);
    if (result._tag === "Failure") {
      const failure = squashAtomCommandFailure(result);
      Dialog.alert(
        gt`Could not save settings`,
        failure instanceof Error ? failure.message : String(failure),
      );
    }
  };
  const title = (
    <Text accessibilityRole="header" textRole="body" className="font-yunoo-medium">
      {gt`Automations are stopped`}
    </Text>
  );
  if (isKeptOff) {
    return (
      <View className="gap-3 px-5 py-4">
        {title}
        <Text textRole="footnote" className="text-foreground-muted">
          {gt`${{ organization: policy?.organization ?? "" }} keeps them off.`}
        </Text>
      </View>
    );
  }
  return (
    <View className="gap-3 px-5 py-4">
      {title}
      <Text textRole="footnote" className="text-foreground-muted">
        {gt`Nothing starts until you restart them. What came due in the meantime is not caught up.`}
      </Text>
      {isReading ? (
        <AppActivityIndicator accessibilityLabel={gt`Reading what would go on…`} />
      ) : (
        (held.data === null
          ? [gt`Those that are on start again, and unfinished runs go on.`]
          : automationsHeldText(held.data, m)
        ).map((line) => (
          <Text key={line} textRole="footnote" className="text-foreground-muted">
            {line}
          </Text>
        ))
      )}
      {mayTurnOn && !isReading ? (
        <Button size="compact" label={gt`Restart`} loading={busy} onPress={() => void restart()} />
      ) : null}
    </View>
  );
}

/** Says that the automations of a machine could not be read, and reads them again. */
export function AutomationsUnread(props: {
  readonly environmentId: EnvironmentId;
  /** Those read before are on screen. */
  readonly isListed: boolean;
}) {
  const gt = useGT();
  const query = useEnvironmentQuery(
    automationEnvironment.list({ environmentId: props.environmentId, input: {} }),
  );
  return (
    <View className="gap-3 px-5 py-4">
      <Text accessibilityRole="alert" textRole="footnote" className="text-foreground-muted">
        {props.isListed
          ? gt`The automations could not be read. Those shown may be out of date.`
          : gt`The automations could not be read.`}
      </Text>
      <Button
        size="compact"
        label={gt`Try again`}
        loading={query.isPending}
        onPress={query.refresh}
      />
    </View>
  );
}

/** Why the automations of a machine are not on screen, with the way out when there is one. */
export function AutomationsNotListed(props: { readonly machine: UnlistedAutomations }) {
  const gt = useGT();
  const { machine } = props;
  switch (machine.kind) {
    case "outdated":
      return <OutdatedServer machine={machine} />;
    case "off":
      return <TurnedOff machine={machine} />;
    case "failed":
      return <AutomationsUnread environmentId={machine.environmentId} isListed={false} />;
    case "loading":
      return (
        <View className="items-center py-8">
          <AppActivityIndicator accessibilityLabel={gt`Reading the automations…`} />
        </View>
      );
    case "unanswered":
      return (
        <Text textRole="footnote" className="px-5 py-4 text-foreground-muted">
          {gt`${{ machine: machine.label }} did not answer.`}
        </Text>
      );
  }
}
