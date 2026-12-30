import type { LinkedBot } from "@yunoo/client-runtime/list-groups";
import type { ThreadDotState } from "@yunoo/client-runtime/state/thread-dot";
import type { IssueActor, YunooIssueStatus } from "@yunoo/contracts";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { BotFace } from "../../components/BotFace";
import { PullRequestAvatar } from "../../features/pull-requests/PullRequestPresentation";
import { ND } from "../metrics";
import { NdStateIcon } from "../NdStateIcon";

const STATUS_DOT: Record<YunooIssueStatus, ThreadDotState["dot"]> = {
  in_review: "review",
  in_progress: "working",
  todo: "replied",
  backlog: "queued",
  done: "done",
  canceled: "stopped",
};

/** The state of an issue, with the marks threads have. Its row says the name. */
export function IssueStatusIcon(props: { readonly status: YunooIssueStatus }) {
  return <NdStateIcon state={{ dot: STATUS_DOT[props.status], detail: null, connection: null }} />;
}

export function useIssueStatusLabels(): Record<YunooIssueStatus, string> {
  const gt = useGT();
  return {
    in_review: gt({ context: "issue status, waiting for a review" })`To review`,
    in_progress: gt({ context: "issue status" })`In progress`,
    todo: gt({ context: "issue status, not started" })`To do`,
    backlog: gt({ context: "issue status, for later" })`Backlog`,
    done: gt({ context: "issue status" })`Done`,
    canceled: gt({ context: "issue status" })`Canceled`,
  };
}

/** Who is on it: the bot at work, else a person, else an empty place. The row says the name. */
export function WhoFace(props: {
  readonly linked: LinkedBot | undefined;
  readonly actor: IssueActor | null | undefined;
  readonly size?: number;
}) {
  const { linked, actor, size = ND.smallFace } = props;
  return (
    <View
      className="shrink-0 items-center justify-center"
      style={{ width: size, height: size }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {linked ? (
        <BotFace
          environmentId={linked.environmentId}
          bot={linked.bot}
          mood="idle"
          size={size}
          smallBadge
        />
      ) : actor ? (
        <PullRequestAvatar actor={actor} size={size - 4} />
      ) : (
        <View
          className="rounded-full border border-dashed border-nd-faint"
          style={{ width: size - 6, height: size - 6, borderWidth: 1.5 }}
        />
      )}
    </View>
  );
}
