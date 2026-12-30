import { appCallCard } from "@yunoo/client-runtime/state/app-call-approval";
import {
  FULL_ACCESS_OVERRIDE_QUESTION,
  fullAccessOverrideExplanation,
  PUSH_HOOKS_APPROVAL_QUESTION,
  pushHooksApprovalRows,
} from "@yunoo/client-runtime/state/thread-requests";
import type { ProviderApprovalPushHooks } from "@yunoo/contracts";
import { useGT, useMessages } from "gt-react-native";
import { type LayoutChangeEvent, View } from "react-native";

import { AppLogo } from "../../components/AppLogo";
import { useEnvironmentBots } from "../../state/bot-directory";
import { CHAT } from "../chat/chatMetrics";
import { NdText } from "../NdText";
import { AppCallFacts } from "./AppCallFacts";
import type { ApprovalRequest } from "./approvalRequest";
import { ExactText } from "./ExactText";
import { RequestBubble, RequestFact, RequestWarning } from "./RequestBubble";
import { useApprovalWords } from "./useApprovalWords";

/** A repository's own scripts, in the order a push runs them. */
function PushHooks(props: {
  readonly pushHooks: ProviderApprovalPushHooks;
  readonly onDrawing: () => () => void;
}) {
  const { pushHooks, onDrawing } = props;
  const gt = useGT();
  const m = useMessages();
  const [branch, ...hooks] = pushHooksApprovalRows(pushHooks, m);
  return (
    <>
      {branch === undefined ? null : (
        <RequestFact label={branch.label}>
          <ExactText text={branch.code} onDrawing={onDrawing} />
        </RequestFact>
      )}
      {hooks.map((hook, index) => (
        <RequestFact
          // oxlint-disable-next-line react/no-array-index-key -- hooks never reorder and two may read alike
          key={index}
          label={`${index + 1}. ${hook.label}${hook.name ? `, ${hook.name}` : ""}`}
        >
          <ExactText text={hook.code} onDrawing={onDrawing} />
        </RequestFact>
      ))}
      <RequestFact label={gt({ context: "who wrote some scripts" })`Written by`}>
        {gt`The repository, not the bot`}
      </RequestFact>
    </>
  );
}

/**
 * All an approval lets through: who asks, the exact text and who wrote it, where, and why. What it
 * shows is named by `shownOf`: add there what is added here.
 */
export function ApprovalBubble(props: {
  readonly request: ApprovalRequest;
  readonly onLayout: (event: LayoutChangeEvent) => void;
  /** Called while some of the text is not drawn; what it returns, once all of it is. */
  readonly onDrawing: () => () => void;
}) {
  const { approval, botId, environmentId, subAgent } = props.request;
  const gt = useGT();
  const m = useMessages();
  const bot = useEnvironmentBots(environmentId).find(({ id }) => id === botId)?.name ?? null;
  const author = subAgent === null ? bot : gt`“${{ title: subAgent }}”`;
  const words = useApprovalWords(approval.requestKind, author);
  const card = approval.appCall === undefined ? null : appCallCard(approval.appCall, m);
  const { machine } = props.request;
  // The folder is said whole: two copies of a project differ by the start of their path.
  const { folder } = props.request;
  const where =
    folder === null
      ? machine === null
        ? gt`The folder is not known here.`
        : gt`On the machine ${{ machine }}. The folder is not known here.`
      : machine === null
        ? gt`Folder ${{ folder }}`
        : gt`Folder ${{ folder }}, on the machine ${{ machine }}`;
  const title =
    card?.title ??
    (approval.pushHooks === undefined ? words.title : m(PUSH_HOOKS_APPROVAL_QUESTION));
  const warnings = [
    ...new Set((approval.options ?? []).flatMap(({ warning }) => (warning ? [warning] : []))),
  ];
  return (
    <View style={{ paddingTop: CHAT.turnGap }} onLayout={props.onLayout}>
      <RequestBubble
        title={title}
        logo={
          approval.appCall === undefined ? null : (
            <AppLogo app={approval.appCall.app} environmentId={environmentId} />
          )
        }
      >
        {subAgent === null ? null : (
          <RequestFact label={gt`Asked by`}>
            {bot === null
              ? gt`“${{ title: subAgent }}”, a sub-agent of this thread`
              : gt`“${{ title: subAgent }}”, a sub-agent of ${{ name: bot }}`}
          </RequestFact>
        )}
        {card !== null ? (
          <AppCallFacts card={card} author={author} />
        ) : (
          <>
            {approval.appName ? (
              <RequestFact label={gt({ context: "an app or a tool" })`App`}>
                {approval.appName}
              </RequestFact>
            ) : null}
            {approval.pushHooks !== undefined ? (
              <PushHooks pushHooks={approval.pushHooks} onDrawing={props.onDrawing} />
            ) : approval.detail ? (
              <RequestFact label={words.text}>
                <ExactText text={approval.detail} onDrawing={props.onDrawing} />
              </RequestFact>
            ) : (
              <RequestWarning>
                {approval.detailPending
                  ? gt`The text of this request has not arrived yet.`
                  : gt`The agent does not say what it would do.`}
              </RequestWarning>
            )}
            <RequestFact label={gt({ context: "the folder and machine of an action" })`Where`}>
              {where}
            </RequestFact>
            {approval.reason ? (
              <RequestFact
                label={
                  author === null ? gt`Why, says the agent` : gt`Why, says ${{ name: author }}`
                }
              >
                {approval.reason}
              </RequestFact>
            ) : null}
          </>
        )}
        {approval.fullAccessOverride === undefined ? null : (
          <RequestFact label={m(FULL_ACCESS_OVERRIDE_QUESTION)}>
            {fullAccessOverrideExplanation(approval.fullAccessOverride, m)}
          </RequestFact>
        )}
        {warnings.map((warning) => (
          <RequestWarning key={warning}>{warning}</RequestWarning>
        ))}
        {card === null ? null : (
          <NdText size="secondary" className="text-nd-muted">
            {card.once}
          </NdText>
        )}
      </RequestBubble>
    </View>
  );
}
