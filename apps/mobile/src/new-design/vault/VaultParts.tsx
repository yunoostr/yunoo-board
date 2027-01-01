import { useAtomRefresh } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import type { EnvironmentId } from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { useRetryEnvironment } from "../../features/connection/useRetryEnvironment";
import { useRetryFeedback } from "../../features/connection/useRetryFeedback";
import { botSecretsEnvironment, type VaultMachine } from "../../state/botSecrets";
import { Note, SmallButton } from "../atelier/AtelierParts";
import { ND } from "../metrics";
import { NdRow } from "../NdRow";

/** The place of three keys while the server sends its list. */
function KeysLoading() {
  const gt = useGT();
  return (
    <View accessible accessibilityLabel={gt`Loading…`}>
      {[0, 1, 2].map((row) => (
        <View
          key={row}
          className="justify-center"
          style={{ height: ND.tallRow, gap: 8, paddingHorizontal: ND.gutter }}
        >
          <View className="rounded-full bg-nd-bubble" style={{ width: 168, height: 14 }} />
          <View className="rounded-full bg-nd-bubble" style={{ width: 120, height: 12 }} />
        </View>
      ))}
    </View>
  );
}

/** The list did not come, or the server could not read it: it is not an empty one. */
function FailedKeys(props: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const { environmentId } = props;
  const again = useAtomRefresh(botSecretsEnvironment.list({ environmentId, input: {} }));
  return (
    <Note tone="error" action={<SmallButton label={gt`Try again`} onPress={again} />}>
      {gt`This server cannot read its keys right now.`}
    </Note>
  );
}

/** Why a machine shows no keys, and what to do about it. An empty list is not such a case. */
export function MissingKeys(props: {
  readonly machine: Exclude<VaultMachine, { readonly kind: "listed" }>;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const retry = useRetryEnvironment();
  const { retrying, start } = useRetryFeedback();
  const { environmentId, kind } = props.machine;
  switch (kind) {
    case "loading":
      return <KeysLoading />;
    case "away":
      return (
        <NdRow
          icon="wifi.slash"
          iconColorClassName="accent-nd-attention"
          title={gt`Not connected. Its keys show when it is back.`}
          trailing={
            retrying ? <AppActivityIndicator colorClassName="accent-nd-muted" /> : gt`Retry`
          }
          disabled={retrying}
          onPress={() => {
            start();
            void retry(environmentId);
          }}
        />
      );
    case "outdated":
      return (
        <Note
          action={
            <SmallButton
              label={gt({ context: "button, updates a server" })`Update`}
              onPress={() => navigation.navigate("SettingsEnvironmentDetail", { environmentId })}
            />
          }
        >
          {gt`This server needs an update to keep keys.`}
        </Note>
      );
    case "denied":
      return <Note>{gt`This device is not allowed to see the keys of your bots.`}</Note>;
    case "failed":
      return <FailedKeys environmentId={environmentId} />;
  }
}
