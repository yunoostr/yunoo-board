import { useNavigation } from "@react-navigation/native";
import { YUNOO_ACCESSORIES, YUNOO_COLORS, type YunooAccessory } from "@yunoo/contracts";
import { T, useGT } from "gt-react-native";
import { useEffect, type ReactNode } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Bouille } from "../../components/Bouille";
import { Button } from "../../components/ui/Button";
import { AppText as Text } from "../../components/ui/AppText";
import { YunooWordmark } from "../../components/YunooWordmark";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { TryDemoButton } from "../connection/TryDemoButton";

// The colors of the mockup, in the order of the accessories they wear.
const BOUILLES: ReadonlyArray<{ readonly color: string; readonly accessory: YunooAccessory }> = [
  { color: YUNOO_COLORS[7], accessory: YUNOO_ACCESSORIES[0] },
  { color: YUNOO_COLORS[0], accessory: YUNOO_ACCESSORIES[1] },
  { color: YUNOO_COLORS[3], accessory: YUNOO_ACCESSORIES[0] },
  { color: YUNOO_COLORS[1], accessory: YUNOO_ACCESSORIES[2] },
  { color: YUNOO_COLORS[2], accessory: YUNOO_ACCESSORIES[4] },
  { color: YUNOO_COLORS[4], accessory: YUNOO_ACCESSORIES[3] },
];

const HEADER_HIDDEN = { headerShown: false } as const;

function Step(props: { readonly number: number; readonly children: ReactNode }) {
  const gt = useGT();
  return (
    <View accessible className="flex-row items-start gap-4">
      <View className="size-7 items-center justify-center rounded-full bg-subtle">
        <Text
          accessibilityLabel={gt`Step ${{ number: props.number }}`}
          className="text-sm font-yunoo-bold text-foreground"
        >
          {props.number}
        </Text>
      </View>
      <Text className="min-w-0 flex-1 text-lg leading-snug text-foreground">{props.children}</Text>
    </View>
  );
}

export function WelcomeScreen() {
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const savePreferences = useAtomCommand(saveMobilePreferences);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- saves on the device that someone starting here has no previous design to be told about
  useEffect(() => {
    void savePreferences({ newDesignNoticeSeen: true });
  }, [savePreferences]);

  return (
    <View className="flex-1 bg-screen">
      <NativeStackScreenOptions options={HEADER_HIDDEN} />
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          flexGrow: 1,
          width: "100%",
          maxWidth: 560,
          alignSelf: "center",
          justifyContent: "space-between",
          gap: 32,
          paddingHorizontal: 24,
          paddingTop: Math.max(insets.top, 24) + 32,
          paddingBottom: Math.max(insets.bottom, 16) + 8,
        }}
      >
        <View className="gap-10">
          <View className="items-center gap-3">
            <YunooWordmark height={96} />
            <Text
              accessibilityRole="header"
              className="mt-5 text-center text-3xl font-yunoo-bold text-foreground"
            >
              <T>Welcome to Yunoo</T>
            </Text>
            <Text className="text-center text-lg text-foreground-muted">
              <T>Your bots and chats, from your phone.</T>
            </Text>
          </View>
          <View className="gap-6">
            <Step number={1}>
              <T>Install Tailscale on this phone and on your machine.</T>
            </Step>
            <Step number={2}>
              <T>
                On the machine, run <Text className="font-mono bg-subtle">yunoo pair</Text> or open
                Settings → Sharing & access.
              </T>
            </Step>
            <Step number={3}>
              <T>Scan the QR code that appears.</T>
            </Step>
          </View>
        </View>
        <View className="gap-5">
          <View
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            className="flex-row justify-between px-2"
          >
            {BOUILLES.map(({ color, accessory }) => (
              <Bouille
                key={color}
                color={color}
                accessory={accessory}
                state="idle"
                size={44}
                still
              />
            ))}
          </View>
          <View className="items-center gap-1">
            <Button
              label={gt`Scan the QR code`}
              icon="qrcode.viewfinder"
              tone="primary"
              fullWidth
              onPress={() => navigation.navigate("ConnectionsNew")}
            />
            <Pressable
              accessibilityRole="button"
              className="min-h-11 items-center justify-center px-4 active:opacity-70"
              onPress={() => navigation.navigate("ConnectionsNew", { focus: "address" })}
            >
              <Text className="text-lg text-foreground-muted">
                <T>Enter an address</T>
              </Text>
            </Pressable>
            <TryDemoButton variant="link" />
          </View>
        </View>
      </ScrollView>
    </View>
  );
}
