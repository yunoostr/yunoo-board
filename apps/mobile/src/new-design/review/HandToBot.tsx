import { sourceControlClients } from "@yunoo/client-runtime/source-control-clients";
import { threadPullRequestKeyOf } from "@yunoo/client-runtime/thread-pull-requests";
import type { PullRequestDetail } from "@yunoo/contracts";
import { useGT } from "gt-react-native";

import { usePullRequestAgentActions } from "../../features/pull-requests/usePullRequestAgentActions";
import type { PullRequestParams } from "../../features/pull-requests/usePullRequestDiff";
import { useLinkedBots } from "../lists/useLinkedBots";
import { NdPill } from "../NdPill";
import { AskSheet } from "./StatusSheets";
import { useSheets } from "./useSheets";

/** Under a remark: prepares the message that asks the bot at work to settle it. Nothing is sent. */
export function HandToBot(props: {
  readonly params: PullRequestParams;
  readonly pr: PullRequestDetail;
  readonly path: string | null;
}) {
  const gt = useGT();
  const { params, pr, path } = props;
  const agent = usePullRequestAgentActions(params, pr, path ?? undefined);
  const host = params.host ?? sourceControlClients.parseChangeRequestUrl(pr.url)?.link.host;
  const { pullRequests } = useLinkedBots();
  const linked = host
    ? pullRequests.get(
        threadPullRequestKeyOf({ host, repository: pr.repository, number: pr.number, url: pr.url }),
      )
    : undefined;
  const sheets = useSheets<"ask">();
  if (!agent.canAsk || pr.state !== "open") return null;
  return (
    <>
      <NdPill
        strong
        label={linked ? gt`Hand to ${{ name: linked.bot.name }}` : gt`Hand to a bot`}
        busy={agent.busy}
        disabled={agent.disabled}
        onPress={() => (agent.chooseThread ? sheets.show("ask") : agent.start("feedback"))}
      />
      <AskSheet {...sheets.props("ask")} agent={agent} only="feedback" />
    </>
  );
}
