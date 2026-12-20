import { useGT } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";

export function InboxScreen() {
  const gt = useGT();
  return (
    <View className="flex-1 items-center justify-center bg-screen px-8">
      <Text textRole="body" className="text-center text-foreground-muted">
        {gt`Nothing is waiting for you right now.`}
      </Text>
    </View>
  );
}
