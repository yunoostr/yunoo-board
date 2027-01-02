import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";

import type { AppSymbolName } from "../../components/ui/AppSymbol";
import { useSelectWorkspaceTab } from "../../features/layout/workspace/useSelectWorkspaceTab";
import {
  useIssueCount,
  usePullRequestCount,
  type MoreCount,
} from "../../features/more/useMoreCounts";
import { PullRequestGlyph } from "../../features/pull-requests/pullRequestGlyphs";
import { useActiveAutomationCount } from "../../state/automations";
import { useHiddenInDemo } from "../../state/demo";

export interface FramePage {
  readonly id: string;
  readonly label: string;
  readonly icon: AppSymbolName;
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
  const hiddenInDemo = useHiddenInDemo();
  const total = (value: MoreCount | null) =>
    value === null || value.count === 0
      ? undefined
      : value.more
        ? gt`${{ count: value.count }}+`
        : String(value.count);
  const pages: ReadonlyArray<FramePage & { readonly route?: string }> = [
    {
      id: "issues",
      route: "ListIssues",
      label: gt({ context: "screen title, list of issues" })`Issues`,
      icon: "git.issue",
      count: total(issues),
      open: () => selectTab("issues"),
    },
    {
      id: "pull-requests",
      label: gt`Pull requests`,
      icon: PullRequestGlyph.pullRequest,
      count: total(pullRequests),
      open: () => selectTab("pullRequests"),
    },
    {
      id: "automations",
      label: gt`Automations`,
      icon: "flowchart",
      count: automations ? String(automations) : undefined,
      open: () => navigation.navigate("Automations"),
    },
    {
      id: "team",
      label: gt`The team`,
      icon: "person.2",
      open: () => navigation.navigate("ListTeam"),
    },
    {
      id: "atelier",
      route: "Atelier",
      label: gt`Atelier`,
      icon: "square.on.circle",
      open: () => navigation.navigate("Atelier"),
    },
    {
      id: "usage",
      route: "SettingsUsage",
      label: gt`Usage`,
      icon: "chart.bar.xaxis",
      open: () => navigation.navigate("SettingsUsage"),
    },
    {
      id: "settings",
      label: gt`Settings`,
      icon: "gearshape",
      apart: true,
      open: () => selectTab("settings"),
    },
  ];
  return pages.filter((page) => page.route === undefined || !hiddenInDemo(page.route));
}
