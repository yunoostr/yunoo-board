import { appCallCard } from "@yunoo/client-runtime/state/app-call-approval";
import type { ProviderApprovalDecision, ProviderApprovalOption } from "@yunoo/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useLayoutEffect, useRef, useState } from "react";
import { View } from "react-native";

import { cn } from "../../lib/cn";
import { useEnvironmentBots } from "../../state/bot-directory";
import { ChatSheet, ChatSheetSegments, ChatSheetTitle } from "../chat/ChatSheet";
import { useCloseChatSheet } from "../chat/chatContext";
import { ND } from "../metrics";
import { NdText } from "../NdText";
import { useLargeText } from "../useLargeText";
import { AnswerButton, AnswerNote, OfflineNote, QuietButton } from "./AnswerButton";
import { type ApprovalRequest, shownOf } from "./approvalRequest";
import { useAnswerGuard } from "./useAnswerGuard";
import { useApprovalWords } from "./useApprovalWords";

type Longer = "acceptForSession" | "acceptAlways";

const isLonger = (decision: ProviderApprovalDecision): decision is Longer =>
  decision === "acceptForSession" || decision === "acceptAlways";

/**
 * What an approval waits for. It can be allowed only once its text was on screen down to its end:
 * until then the same place goes on reading. Refusing is always there.
 */
export function ApprovalAnswers(props: {
  readonly request: ApprovalRequest;
  /** Its whole text was on screen. */
  readonly read: boolean;
  readonly onReadOn: () => void;
  /** Stops the run of a request nothing can answer any more. */
  readonly onStop: () => void;
}) {
  const { request, read } = props;
  const { approval } = request;
  const gt = useGT();
  const m = useMessages();
  const bots = useEnvironmentBots(request.environmentId);
  const bot = bots.find(({ id }) => id === request.botId)?.name ?? null;
  const words = useApprovalWords(approval.requestKind, bot);
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const stacked = useLargeText();
  const live = approval.responseCapability === "live";
  // Nobody allows what they cannot read yet.
  const pending = approval.detailPending === true;
  const shown = JSON.stringify([shownOf(request), request.projectRules]);
  // What was shown when the choice was opened: it is about that alone.
  const [choosingFor, setChoosing] = useState<string | null>(null);
  const choosing = choosingFor === shown;
  const guarded = useAnswerGuard(`${read}:${choosing}:${shown}`);
  const onScreen = useRef(shown);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- tells an answer that waits for its sheet to close what is asked by then
  useLayoutEffect(() => {
    onScreen.current = shown;
  }, [shown]);

  const answer = async (decision: ProviderApprovalDecision) => {
    if (sending) return;
    setSending(true);
    setFailed(false);
    const taken = await request.respond(approval.requestId, decision);
    // Once taken it stays shut until the machine takes the request away.
    if (taken) return;
    setSending(false);
    setFailed(true);
  };

  if (!live) {
    return (
      <View className="gap-2">
        <AnswerNote>
          {bot === null
            ? gt`The agent can no longer receive this answer.`
            : gt`${{ name: bot }} can no longer receive this answer.`}
        </AnswerNote>
        <AnswerButton
          title={bot === null ? gt`Stop the agent` : gt`Stop ${{ name: bot }}`}
          effect={gt`Write afterwards to go on`}
          disabled={request.blocked !== null}
          onPress={() => guarded(props.onStop)}
        />
      </View>
    );
  }

  const card = approval.appCall === undefined ? null : appCallCard(approval.appCall, m);
  const offered: ReadonlyArray<Pick<ProviderApprovalOption, "decision" | "label">> =
    approval.options ?? [
      { decision: "accept", label: "" },
      { decision: "acceptForSession", label: gt`Allow session` },
      { decision: "decline", label: "" },
    ];
  // An app is allowed one call at a time.
  const more = card === null && !pending ? offered : [];
  const longer = more.flatMap(({ decision, label }) =>
    isLonger(decision) ? [{ decision, label }] : [],
  );
  if (
    !pending &&
    request.projectRules !== null &&
    !longer.some((each) => each.decision === "acceptAlways")
  ) {
    longer.push({ decision: "acceptAlways", label: "" });
  }
  const others = more.filter(({ decision }) => decision === "cancel");
  const offers = (decision: ProviderApprovalDecision) =>
    offered.some((option) => option.decision === decision);
  const disabled = sending || request.blocked !== null;
  const hooks = approval.pushHooks !== undefined;

  return (
    <View className="gap-2">
      {request.blocked === "denied" ? (
        <AnswerNote tone="plain">{gt`This connection cannot respond to approvals.`}</AnswerNote>
      ) : request.blocked === "offline" ? (
        <OfflineNote machine={request.machine} />
      ) : failed ? (
        <AnswerNote tone="failed">{gt`The answer was not sent. Try again.`}</AnswerNote>
      ) : null}
      <View className={cn("gap-2", !stacked && "flex-row items-stretch")}>
        {offers("decline") ? (
          <AnswerButton
            half={!stacked}
            title={card?.refuse ?? gt({ context: "verb, says no to a request" })`Refuse`}
            effect={card !== null || hooks ? gt`Nothing is sent` : words.refuses}
            disabled={disabled}
            onPress={() => guarded(() => void answer("decline"))}
          />
        ) : null}
        {pending ? null : !read ? (
          <AnswerButton
            half={!stacked}
            strong
            icon="arrow.down"
            title={gt`Read on`}
            effect={gt`Before allowing`}
            // Reading asks for nothing: only an answer does.
            onPress={props.onReadOn}
          />
        ) : offers("accept") ? (
          <AnswerButton
            half={!stacked}
            strong
            title={card?.allow ?? gt({ context: "verb, says yes to a request" })`Allow`}
            effect={card !== null ? gt`Just this once` : hooks ? gt`For this push` : words.allows}
            disabled={disabled}
            onPress={() => guarded(() => void answer("accept"))}
          />
        ) : null}
      </View>
      {longer.length === 0 && others.length === 0 ? null : (
        <View className="flex-row flex-wrap justify-center">
          {longer.length === 0 ? null : (
            <QuietButton
              label={gt`Allow for longer`}
              disabled={disabled || !read}
              onPress={() => guarded(() => setChoosing(shown))}
            />
          )}
          {others.map((option) => (
            <QuietButton
              key={option.decision}
              label={option.label}
              disabled={disabled}
              onPress={() => guarded(() => void answer(option.decision))}
            />
          ))}
        </View>
      )}
      {choosing ? (
        <ChatSheet onClosed={() => setChoosing(null)}>
          <LongerPage
            choices={longer}
            rules={request.projectRules}
            onAllow={(decision) => {
              if (onScreen.current === shown) void answer(decision);
            }}
          />
        </ChatSheet>
      ) : null}
    </View>
  );
}

/** How long to allow, and exactly what that lets through from then on. */
function LongerPage(props: {
  readonly choices: ReadonlyArray<{ readonly decision: Longer; readonly label: string }>;
  readonly rules: ApprovalRequest["projectRules"];
  readonly onAllow: (decision: Longer) => void;
}) {
  const { rules } = props;
  const gt = useGT();
  const close = useCloseChatSheet();
  const [decision, setDecision] = useState<Longer | null>(props.choices[0]?.decision ?? null);
  const guarded = useAnswerGuard(decision ?? "");
  const chosen = props.choices.find((choice) => choice.decision === decision);
  if (chosen === undefined) return null;
  const project = chosen.decision === "acceptAlways" && rules !== null;
  return (
    <>
      <ChatSheetTitle title={gt`Allow for longer`} />
      {props.choices.length < 2 ? null : (
        <ChatSheetSegments
          label={gt`Allow for longer`}
          choices={props.choices.map((choice) => ({
            value: choice.decision,
            label:
              choice.decision === "acceptForSession"
                ? gt`This thread`
                : rules !== null
                  ? gt`This project`
                  : gt({ context: "how long something is allowed" })`Always`,
          }))}
          value={chosen.decision}
          onChange={setDecision}
        />
      )}
      <View className="gap-3 pb-4 pt-3" style={{ paddingHorizontal: ND.gutter }}>
        {project ? (
          <>
            <NdText className="text-nd-muted">
              {gt`No thread of this project will ask you again for:`}
            </NdText>
            <View className="gap-1.5">
              {rules.rules.map((rule) => (
                <NdText key={rule} size="secondary" className="font-mono">
                  {rule}
                </NdText>
              ))}
            </View>
            <NdText size="secondary" className="text-nd-muted">
              {gt`Saved in ${{ file: rules.file }}. To take a rule back, remove it from that file.`}
            </NdText>
          </>
        ) : (
          <>
            <NdText className="text-nd-muted">
              {chosen.decision === "acceptForSession"
                ? gt`This request goes ahead, and those like it will no longer ask while the session lasts.`
                : gt`This request goes ahead, and those like it will no longer ask.`}
            </NdText>
            {chosen.label === "" ? null : (
              <NdText size="secondary" className="text-nd-muted">
                {gt`In the agent's own words: “${{ label: chosen.label }}”`}
              </NdText>
            )}
          </>
        )}
      </View>
      <View style={{ paddingHorizontal: ND.bubbleGutter }}>
        <AnswerButton
          strong
          title={
            project ? gt`Save and allow` : gt({ context: "verb, says yes to a request" })`Allow`
          }
          onPress={() => guarded(() => close(() => props.onAllow(chosen.decision)))}
        />
      </View>
    </>
  );
}
