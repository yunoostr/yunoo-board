import type { Icon } from "@tabler/icons-react-native/types";
import IconChartBar from "@tabler/icons-react-native/IconChartBar";
import IconCircleDot from "@tabler/icons-react-native/IconCircleDot";
import IconGitPullRequest from "@tabler/icons-react-native/IconGitPullRequest";
import IconSettings from "@tabler/icons-react-native/IconSettings";
import IconSitemap from "@tabler/icons-react-native/IconSitemap";
import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";

import { useSelectWorkspaceTab } from "../../features/layout/workspace/useSelectWorkspaceTab";
import {
  useIssueCount,
  usePullRequestCount,
  type MoreCount,
} from "../../features/more/useMoreCounts";
import { useActiveAutomationCount } from "../../state/automations";

export interface FramePage {
  readonly id: string;
  readonly label: string;
  readonly icon: Icon;
  /** Left out until it is known, and at zero. */
  readonly count?: string | undefined;
  /** Stands apart from the rows above it. */
  readonly apart?: boolean;
  readonly open: () => void;
}

/** The pages of the space, in the order of the sheet that lists them. Add a page here only. */
export function useFramePages(): readonly FramePage[] {
  const gt = useGT();
  const navigation = useNavigation();
  const selectTab = useSelectWorkspaceTab();
  const issues = useIssueCount();
  const pullRequests = usePullRequestCount();
  const automations = useActiveAutomationCount();
  const total = (value: MoreCount | null) =>
    value === null || value.count === 0
      ? undefined
      : value.more
        ? gt`${{ count: value.count }}+`
        : String(value.count);
  return [
    {
      id: "issues",
      label: gt({ context: "screen title, list of issues" })`Issues`,
      icon: IconCircleDot,
      count: total(issues),
      open: () => selectTab("issues"),
    },
    {
      id: "pull-requests",
      label: gt`Pull requests`,
      icon: IconGitPullRequest,
      count: total(pullRequests),
      open: () => selectTab("pullRequests"),
    },
    {
      id: "automations",
      label: gt`Automations`,
      icon: IconSitemap,
      count: automations ? String(automations) : undefined,
      open: () => navigation.navigate("Automations"),
    },
    {
      id: "usage",
      label: gt`Usage`,
      icon: IconChartBar,
      open: () => navigation.navigate("SettingsUsage"),
    },
    {
      id: "settings",
      label: gt`Settings`,
      icon: IconSettings,
      apart: true,
      open: () => selectTab("settings"),
    },
  ];
}
