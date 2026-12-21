import { T, useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable } from "react-native";

import { Button } from "../../components/ui/Button";
import { AppText as Text } from "../../components/ui/AppText";
import { connectDemo } from "../../connection/onboarding";
import { useAtomCommand } from "../../state/use-atom-command";

/**
 * Adds the demo environment, which the app answers itself: sample bots and chats to try Yunoo
 * without a machine. `onAdded` runs once it is saved.
 */
export function TryDemoButton(props: {
  readonly variant: "link" | "button";
  readonly onAdded?: () => void;
}) {
  const gt = useGT();
  const addDemo = useAtomCommand(connectDemo);
  const [adding, setAdding] = useState(false);
  const label = gt`Try with demo data`;
  const onPress = async () => {
    if (adding) return;
    setAdding(true);
    const result = await addDemo({ label: gt({ context: "environment name" })`Demo` });
    setAdding(false);
    if (result._tag === "Success") props.onAdded?.();
  };

  if (props.variant === "button") {
    return (
      <Button
        label={label}
        tone="secondary"
        fullWidth
        loading={adding}
        disabled={adding}
        onPress={() => void onPress()}
      />
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ busy: adding }}
      className="min-h-11 items-center justify-center px-4 active:opacity-70"
      disabled={adding}
      onPress={() => void onPress()}
    >
      <Text className="text-center text-lg text-foreground-muted">
        <T>Try with demo data</T>
      </Text>
    </Pressable>
  );
}
