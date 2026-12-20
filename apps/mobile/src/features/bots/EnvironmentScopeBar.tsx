import { useAtomMount } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { cn } from "../../lib/cn";
import { environmentConnectionTracksAtom } from "../../state/environment-unreachable";
import { useEnvironmentScope } from "../../state/environment-scope";
import { connectionTally, showsEnvironmentScope } from "./environment-scope.logic";

/** Under the Bots title: which environment the tab shows, and how many answer. */
export function EnvironmentScopeBar() {
  const gt = useGT();
  const navigation = useNavigation();
  useAtomMount(environmentConnectionTracksAtom);
  const { environments, environmentId } = useEnvironmentScope();
  const tally = connectionTally(environments);
  if (!showsEnvironmentScope(tally)) return null;

  const selected = environments.find((environment) => environment.environmentId === environmentId);
  const allConnected = tally.connected === tally.total;
  const label = selected?.label ?? gt`All environments`;
  const status = allConnected
    ? gt`${{ count: tally.connected }} connected`
    : gt`${{ connected: tally.connected }} of ${{ total: tally.total }}`;
  const openSheet = () => navigation.navigate("EnvironmentScope");

  return (
    <View className="flex-row items-center justify-between gap-3 px-5 pb-3">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Environment: ${{ name: label }}`}
        className="min-w-0 shrink flex-row items-center gap-2 rounded-full bg-subtle px-4 py-2.5 active:opacity-70"
        onPress={openSheet}
      >
        <SymbolView
          name={selected === undefined ? "square.grid.2x2" : "desktopcomputer"}
          size={16}
          tintColorClassName="accent-foreground-muted"
          type="monochrome"
        />
        <Text className="min-w-0 shrink text-base text-foreground" numberOfLines={1}>
          {label}
        </Text>
        <SymbolView
          name="chevron.down"
          size={12}
          tintColorClassName="accent-foreground-muted"
          type="monochrome"
        />
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={status}
        className="flex-row items-center gap-2 active:opacity-70"
        onPress={openSheet}
      >
        <View
          className={cn(
            "size-2.5 rounded-full",
            allConnected ? "bg-adaptive-emerald-600-400" : "bg-warning-foreground",
          )}
        />
        <Text
          className={cn(
            "text-base",
            allConnected ? "text-foreground-muted" : "text-warning-foreground",
          )}
        >
          {status}
        </Text>
      </Pressable>
    </View>
  );
}
