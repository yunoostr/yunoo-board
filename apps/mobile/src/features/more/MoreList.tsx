import { useNavigation } from "@react-navigation/native";
import Constants from "expo-constants";
import { part, plural, useGT } from "gt-react-native";
import { Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useResolveClassNames } from "uniwind";

import { YunooWordmark } from "../../components/YunooWordmark";
import { AppText as Text } from "../../components/ui/AppText";
import { ListRow } from "../../components/ui/ListRow";
import { ListSection } from "../../components/ui/ListSection";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import {
  ArchiveIcon,
  ChartNoAxesColumnIcon,
  CircleDotIcon,
  type DrawnIcon,
  FolderIcon,
  GitPullRequestArrowIcon,
  ServerIcon,
  SettingsIcon,
  WorkflowIcon,
} from "../../icons";
import { useActiveAutomationCount } from "../../state/automations";
import { useHiddenInDemo } from "../../state/demo";
import { useSelectWorkspaceTab } from "../layout/workspace/useSelectWorkspaceTab";
import { useWorkspaceTabControls } from "../layout/workspace/WorkspaceTabsContext";
import {
  useEnvironmentCount,
  useIssueCount,
  usePullRequestCount,
  type MoreCount,
} from "./useMoreCounts";

interface MoreRow {
  readonly id: string;
  /** Of a page the demo may leave out. */
  readonly route?: string;
  readonly label: string;
  readonly icon: DrawnIcon;
  /** The figure on the right, left out until it is known. */
  readonly detail?: string | undefined;
  readonly onPress: () => void;
}

/** The More tab: every screen the bar has no tab for, in two groups. */
export function MoreList() {
  const gt = useGT();
  const navigation = useNavigation();
  const selectTab = useSelectWorkspaceTab();
  const workspace = useWorkspaceTabControls();
  const insets = useSafeAreaInsets();
  const { color } = useResolveClassNames("text-foreground");
  const issues = useIssueCount();
  const pullRequests = usePullRequestCount();
  const activeAutomations = useActiveAutomationCount();
  const environments = useEnvironmentCount();
  const hiddenInDemo = useHiddenInDemo();
  const total = (value: MoreCount | null) =>
    value === null ? undefined : value.more ? gt`${{ count: value.count }}+` : String(value.count);
  const version = Constants.expoConfig?.version ?? "0.0.0";
  const rows: readonly (readonly MoreRow[])[] = [
    [
      {
        id: "issues",
        route: "ListIssues",
        label: gt({ context: "screen title, list of issues" })`Issues`,
        icon: CircleDotIcon,
        detail: total(issues),
        onPress: () => selectTab("issues"),
      },
      {
        id: "pull-requests",
        label: gt`Pull requests`,
        icon: GitPullRequestArrowIcon,
        detail: total(pullRequests),
        onPress: () => selectTab("pullRequests"),
      },
      {
        id: "automations",
        label: gt`Automations`,
        icon: WorkflowIcon,
        detail:
          activeAutomations === null || activeAutomations === 0
            ? undefined
            : gt`${plural({ count: activeAutomations }, { one: part`${{ count: activeAutomations }} active`, other: part`${{ count: activeAutomations }} active` })}`,
        onPress: () => navigation.navigate("Automations"),
      },
      {
        id: "projects",
        route: "SettingsProjectOverview",
        label: gt`Projects`,
        icon: FolderIcon,
        onPress: () => navigation.navigate("SettingsProjectOverview"),
      },
      {
        id: "archives",
        label: gt({ context: "archived threads, shown in the More list" })`Archives`,
        icon: ArchiveIcon,
        onPress: () => navigation.navigate("SettingsArchive"),
      },
    ],
    [
      {
        id: "environments",
        label: gt`Environments`,
        icon: ServerIcon,
        detail:
          environments === null
            ? undefined
            : gt`${{ connected: environments.connected }} of ${{ linked: environments.linked }}`,
        onPress: () => navigation.navigate("Connections"),
      },
      {
        id: "usage",
        route: "SettingsUsage",
        label: gt`Usage`,
        icon: ChartNoAxesColumnIcon,
        onPress: () => navigation.navigate("SettingsUsage"),
      },
      {
        id: "settings",
        label: gt`Settings`,
        icon: SettingsIcon,
        onPress: () => selectTab("settings"),
      },
    ],
  ];
  const groups = rows.map((group) =>
    group.filter((row) => row.route === undefined || !hiddenInDemo(row.route)),
  );
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      showsVerticalScrollIndicator={false}
      className="flex-1 bg-screen"
      contentContainerClassName="gap-4 px-5 pt-4"
      contentContainerStyle={{
        paddingBottom: Math.max(Math.max(insets.bottom, 18) + 18, workspace?.bottomClearance ?? 0),
      }}
    >
      {groups.map((rows) => (
        <ListSection key={rows[0]!.id}>
          {rows.map((row) => (
            <ListRow
              key={row.id}
              label={row.label}
              leading={<row.icon size={Platform.OS === "android" ? 24 : 22} color={color} />}
              {...(row.detail === undefined ? {} : { detail: row.detail })}
              onPress={row.onPress}
            />
          ))}
        </ListSection>
      ))}
      <View accessible className="items-center gap-1 pt-4">
        <View className="flex-row items-center gap-2">
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <YunooWordmark height={24} />
          </View>
          <Text className="text-xl font-yunoo-bold tracking-[-0.4px] text-foreground">Yunoo</Text>
        </View>
        <Text textRole="footnote" className="text-foreground-muted">
          {gt`version ${{ version }}`}
        </Text>
      </View>
    </ScrollView>
  );
}
