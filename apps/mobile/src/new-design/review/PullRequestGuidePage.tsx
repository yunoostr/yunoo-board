import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { PullRequestGuideContent } from "../../features/pull-requests/guide/PullRequestGuideScreen";
import type { PullRequestParams } from "../../features/pull-requests/usePullRequestDiff";
import { ND } from "../metrics";

/** Where to start reading a pull request: the stops of its guide, or the way to have one written. */
export function PullRequestGuidePage({ route }: StaticScreenProps<PullRequestParams>) {
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  return (
    <View className="flex-1 bg-screen">
      <AppBar title={gt`Where to start`} onBack={() => navigation.goBack()} />
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{
          paddingHorizontal: ND.gutter,
          paddingTop: 8,
          paddingBottom: insets.bottom + 24,
        }}
      >
        <PullRequestGuideContent params={route.params} />
      </ScreenScrollView>
    </View>
  );
}
