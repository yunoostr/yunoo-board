import { useAtomValue } from "@effect/atom-react";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { pushPermissionAtom, requestPushPermission } from "./pushPermission";

/** Offered until the system has been asked; a refusal makes it disappear. `plain` is a row of the page, not a card. */
export function PushPermissionRow(props: { readonly plain?: boolean }) {
  const gt = useGT();
  const permission = useAtomValue(pushPermissionAtom);
  const [requesting, setRequesting] = useState(false);
  if (permission !== "undetermined") return null;
  const request = () => {
    setRequesting(true);
    void requestPushPermission().finally(() => setRequesting(false));
  };
  return (
    <View
      className={
        props.plain
          ? "mb-2 flex-row items-center gap-3 py-2"
          : "mb-4 flex-row items-center gap-3 rounded-2xl border border-border bg-card py-3 pl-4 pr-3"
      }
    >
      <SymbolView name="bell.badge" size={20} tintColorClassName="accent-icon-muted" />
      <Text textRole="footnote" className="min-w-0 flex-1 font-yunoo-medium text-foreground">
        {gt`Get notified when a bot is waiting for your decision`}
      </Text>
      <Button
        label={gt({ context: "button, turns on push notifications" })`Turn on`}
        tone={props.plain ? "contrast" : "primary"}
        size="compact"
        loading={requesting}
        onPress={request}
      />
    </View>
  );
}
