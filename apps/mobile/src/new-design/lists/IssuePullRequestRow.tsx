import type { EnvironmentId, ProjectId } from "@yunoo/contracts";
import { useGT } from "gt-react-native";

import { PullRequestGlyph } from "../../features/pull-requests/pullRequestGlyphs";
import { useOpenPullRequest } from "../../native/useOpenPullRequest";
import { NdRow } from "../NdRow";

/** The pull request of an issue: its page in the app, or its site when the app cannot show it. */
export function IssuePullRequestRow(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly url: string;
}) {
  const gt = useGT();
  const { environmentId, projectId, url } = props;
  const openPullRequest = useOpenPullRequest({ context: { environmentId, projectId } });
  return (
    <NdRow
      icon={PullRequestGlyph.pullRequest}
      title={gt`Pull request`}
      trailing={/\/(\d+)\/?$/.exec(url)?.[1] ?? ""}
      chevron
      onPress={() => void openPullRequest(url)}
    />
  );
}
