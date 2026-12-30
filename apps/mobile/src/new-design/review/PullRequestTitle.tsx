import { sourceControlClients } from "@yunoo/client-runtime/source-control-clients";
import type { PullRequestDetail, PullRequestListEntry, PullRequestSummary } from "@yunoo/contracts";
import { select, useGT } from "gt-react-native";
import { View } from "react-native";

import { changeRequestTermKind } from "../../lib/changeRequestTerm";
import { ND } from "../metrics";
import { NdIcon } from "../NdIcon";
import { TITLE_MAX_SCALE } from "../NdHeader";
import { NdText } from "../NdText";
import { useLargeText } from "../useLargeText";
import { pullRequestIcon } from "../lists/PullRequestsPage";

export type KnownPullRequest = PullRequestDetail | PullRequestListEntry | PullRequestSummary;

/** Where the pull request stands, in the words under its title. */
export function usePullRequestSubtitle(
  pr: KnownPullRequest | undefined,
  number: number,
  connected: boolean,
): string {
  const gt = useGT();
  const term = changeRequestTermKind(sourceControlClients.get(pr?.provider).changeRequest);
  const name = gt`${select(
    { term },
    {
      mr: "Merge request",
      cr: "Change request",
      other: "Pull request",
    },
  )} ${{ number: String(number) }}`;
  const state =
    pr?.state === "merged"
      ? gt`Merged into ${{ branch: pr.baseBranch }}`
      : pr?.state === "closed"
        ? gt({ context: "pull request state" })`Closed`
        : pr?.isDraft === true
          ? gt({ context: "pull request state" })`Draft`
          : null;
  return [state, name, connected ? null : gt`Offline`].filter((part) => part !== null).join(" · ");
}

/** The header of a pull request: the mark of its state, its title and what it is. */
export function PullRequestTitle(props: {
  readonly pr: KnownPullRequest;
  readonly subtitle: string;
}) {
  const { pr, subtitle } = props;
  const lines = useLargeText() ? 2 : 1;
  const { icon, tint } = pullRequestIcon({ state: pr.state, isDraft: pr.isDraft === true });
  return (
    <View className="min-w-0 shrink flex-row items-center" style={{ gap: 12 }}>
      <NdIcon name={icon} size={ND.headerIcon} tintColorClassName={tint} />
      <View className="min-w-0 shrink">
        <NdText
          accessibilityRole="header"
          weight="semibold"
          maxFontSizeMultiplier={TITLE_MAX_SCALE}
          numberOfLines={lines}
        >
          {pr.title}
        </NdText>
        <NdText
          size="caption"
          className="text-nd-muted"
          maxFontSizeMultiplier={TITLE_MAX_SCALE}
          numberOfLines={lines}
        >
          {subtitle}
        </NdText>
      </View>
    </View>
  );
}
