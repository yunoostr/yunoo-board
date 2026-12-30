import { useAtomValue } from "@effect/atom-react";
import { approvalTextShown } from "@yunoo/client-runtime/state/approval-text-arrival";
import { userInputQuestionParts } from "@yunoo/client-runtime/state/inbox";
import { isPendingUserInputOptionSelected } from "@yunoo/client-runtime/state/pending-user-input";
import {
  approvalTextParts,
  FULL_ACCESS_OVERRIDE_QUESTION,
  fullAccessOverrideExplanation,
  PUSH_HOOKS_APPROVAL_QUESTION,
  pushHooksApprovalRows,
  type ThreadPendingApproval,
  type ThreadPendingUserInput,
  type ThreadUserInputQuestion,
} from "@yunoo/client-runtime/state/thread-requests";
import { buildPendingUserInputAnswers } from "@yunoo/client-runtime/state/pending-user-input";
import type { ProviderApprovalOption, ScopedThreadRef } from "@yunoo/contracts";
import { markdownExcerpt } from "@yunoo/shared/markdownExcerpt";
import { msg, plural, part as gtPart } from "gt-i18n";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ScrollView, ScrollViewContent, Text, TextInput, View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import {
  dismissUserInput,
  respondingRequestsAtom,
  respondToApproval,
  selectUserInputOption,
  setUserInputCustomAnswer,
  submitUserInput,
  userInputDrafts,
  userInputDraftsAtom,
} from "../../state/threadRequests.ts";
import { Button } from "../../ui/Button.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useTheme } from "../../ui/theme.ts";
import { AppCallCard } from "./AppCallCard.tsx";
import { MessageMarkdown } from "./MessageMarkdown.tsx";

const NO_LONGER_AVAILABLE = msg(
  "The provider process for this request is no longer available. Interrupt or restart the run to continue.",
);

export function Card(props: { readonly children: React.ReactNode }) {
  const theme = useTheme();
  return (
    <View
      layout={{ gap: 10, padding: 16, borderWidth: 1 }}
      style={{ background: theme.cardAlt, cornerRadius: 20, borderColor: theme.border }}
    >
      {props.children}
    </View>
  );
}

export function Eyebrow(props: { readonly children: string }) {
  const theme = useTheme();
  return (
    <Text fontSize={11} fontWeight="bold" color={theme.secondary}>
      {props.children.toUpperCase()}
    </Text>
  );
}

/** An answered request: a glyph and its one-line outcome. */
export function RequestOutcome(props: {
  readonly icon: string;
  readonly label: string;
  readonly onPress?: () => void;
}) {
  const theme = useTheme();
  const row = (
    <View
      layout={{
        minHeight: 36,
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingLeft: 4,
        paddingRight: 4,
      }}
    >
      <Icon name={props.icon} size={13} color={theme.iconSubtle} />
      <Text fontSize={14} color={theme.muted} numberOfLines={2} layout={{ flex: 1 }}>
        {props.label}
      </Text>
    </View>
  );
  return props.onPress === undefined ? row : <Pressable onPress={props.onPress}>{row}</Pressable>;
}

export function RequestTitle(props: { readonly title: string; readonly detail?: string }) {
  const theme = useTheme();
  return (
    <View layout={{ gap: 4 }}>
      <Text fontSize={16} fontWeight="bold" color={theme.foreground}>
        {props.title}
      </Text>
      {props.detail?.trim() ? (
        <Text fontSize={14} lineHeight={20} color={theme.muted}>
          {props.detail}
        </Text>
      ) : null}
    </View>
  );
}

export function RequestError(props: { readonly message: string | null }) {
  const theme = useTheme();
  return props.message === null ? null : (
    <Text fontSize={14} color={theme.danger}>
      {props.message}
    </Text>
  );
}

export function RequestNote(props: { readonly children: string }) {
  const theme = useTheme();
  return (
    <Text fontSize={12} lineHeight={17} color={theme.muted}>
      {props.children}
    </Text>
  );
}

/** A single-line field in a request card or sheet. Its text is the caller's to keep. */
export function RequestField(props: {
  readonly placeholder: string;
  readonly defaultValue?: string;
  readonly editable: boolean;
  readonly onChange: (text: string) => void;
}) {
  const theme = useTheme();
  return (
    <TextInput
      placeholder={props.placeholder}
      defaultValue={props.defaultValue ?? ""}
      onTextChanged={(change) => props.onChange(change.text)}
      onBeforeTextChange={(edit) => (props.editable ? edit.proposedText : edit.text)}
      layout={{
        height: 48,
        paddingLeft: 14,
        paddingRight: 14,
        borderWidth: 1,
      }}
      style={{
        background: theme.inputBackground,
        cornerRadius: 16,
        borderColor: theme.inputBorder,
      }}
    />
  );
}

/** apps/mobile's PendingApprovalCard: what the agent asks to do and the provider's choices. */
export function PendingApprovalCard(props: {
  readonly threadRef: ScopedThreadRef;
  readonly approval: ThreadPendingApproval;
  readonly canOperate: boolean;
}) {
  const theme = useTheme();
  const m = useMessages();
  const { approval } = props;
  const responding = useAtomValue(respondingRequestsAtom)[approval.requestId] === true;
  const [explanationOpen, setExplanationOpen] = useState(false);
  const { requestId, detailPending } = approval;
  // Times when the text came on the screen: `respondToApproval` lets nobody allow it before, nor
  // with a press that was meant for what the card showed without it.
  useLayoutEffect(() => {
    approvalTextShown({ requestId, ...(detailPending ? { detailPending } : {}) });
  }, [requestId, detailPending]);
  const allOptions: ReadonlyArray<ProviderApprovalOption> = approval.options ?? [
    { decision: "accept", label: m(msg("Allow once")) },
    { decision: "acceptForSession", label: m(msg("Allow session")) },
    {
      decision: "decline",
      label: m(msg({ context: "verb, rejects the approval request" })`Decline`),
    },
  ];
  const options = detailPending
    ? allOptions.filter((option) => option.decision === "decline")
    : allOptions;
  const warning = options.find((option) => option.warning)?.warning;
  const canRespond = approval.responseCapability === "live";
  if (approval.appCall) {
    return (
      <AppCallCard
        key={approval.requestId}
        appCall={approval.appCall}
        disabled={!canRespond || responding || !props.canOperate}
        onAnswer={async (decision) =>
          (await respondToApproval(props.threadRef, approval.requestId, decision))?._tag ===
          "Success"
        }
        closed={canRespond ? null : m(NO_LONGER_AVAILABLE)}
        notice={props.canOperate ? null : m(msg("This connection cannot respond to approvals."))}
      />
    );
  }
  const { pushHooks } = approval;
  const detail = !pushHooks && approval.detail ? approvalTextParts(approval.detail) : null;
  const detailText = (parts: ReadonlyArray<{ readonly text: string }>) =>
    parts.map((part) => part.text).join("");
  return (
    <Card>
      <Eyebrow>{m(msg("Approval needed"))}</Eyebrow>
      <Text fontSize={18} fontWeight="bold" color={theme.foreground}>
        {pushHooks ? m(PUSH_HOOKS_APPROVAL_QUESTION) : (approval.appName ?? approval.requestKind)}
      </Text>
      {pushHooks ? (
        <View layout={{ gap: 6 }}>
          {pushHooksApprovalRows(pushHooks, m).map((row) => (
            <View key={`${row.label}:${row.code}`} layout={{ gap: 2 }}>
              <Text fontSize={12} color={theme.muted}>
                {row.label}
              </Text>
              <Text fontSize={14} lineHeight={20} color={theme.foreground}>
                {row.name ? `${row.name}  ${row.code}` : row.code}
              </Text>
            </View>
          ))}
        </View>
      ) : detailPending ? (
        <Text fontSize={14} lineHeight={20} color={theme.secondary}>
          {m(msg("The text of this request has not arrived yet."))}
        </Text>
      ) : detail ? (
        <>
          <ApprovalTextScroll text={detailText(detail.parts)} />
          {detail.hiddenLength > 0 ? (
            <>
              <Text fontSize={12} lineHeight={18} color={theme.warningForeground}>
                {m(
                  msg`${plural({ count: detail.hiddenLength }, { one: gtPart`… ${{ hidden: detail.hiddenLength.toLocaleString() }} character in the middle is not shown.`, other: gtPart`… ${{ hidden: detail.hiddenLength.toLocaleString() }} characters in the middle are not shown.` })} The text ends with:`,
                )}
              </Text>
              <ApprovalTextScroll text={detailText(detail.tail)} />
            </>
          ) : null}
        </>
      ) : null}
      {approval.reason ? (
        <Text fontSize={12} lineHeight={18} color={theme.warningForeground}>
          {approval.reason}
        </Text>
      ) : null}
      {approval.fullAccessOverride ? (
        <Pressable onPress={() => setExplanationOpen((open) => !open)} layout={{ gap: 4 }}>
          <Text fontSize={12} fontWeight="bold" color={theme.secondary}>
            {m(FULL_ACCESS_OVERRIDE_QUESTION)}
          </Text>
          {explanationOpen ? (
            <Text fontSize={12} lineHeight={18} color={theme.muted}>
              {fullAccessOverrideExplanation(approval.fullAccessOverride, m)}
            </Text>
          ) : null}
        </Pressable>
      ) : null}
      {canRespond ? null : (
        <Text fontSize={14} lineHeight={20} color={theme.muted}>
          {m(NO_LONGER_AVAILABLE)}
        </Text>
      )}
      {warning ? (
        <Text fontSize={12} lineHeight={18} color={theme.warningForeground}>
          {warning}
        </Text>
      ) : null}
      <View layout={{ gap: 8 }}>
        {options.map((option) => (
          <Button
            key={option.decision}
            label={option.label}
            tone={
              option.decision === "accept"
                ? "primary"
                : option.decision === "decline"
                  ? "danger"
                  : "secondary"
            }
            disabled={!canRespond || responding || !props.canOperate}
            onPress={() =>
              void respondToApproval(props.threadRef, approval.requestId, option.decision)
            }
            fullWidth
          />
        ))}
      </View>
      {props.canOperate ? null : (
        <Text fontSize={12} color={theme.muted}>
          {m(msg("This connection cannot respond to approvals."))}
        </Text>
      )}
    </Card>
  );
}

function ApprovalTextScroll(props: { readonly text: string }) {
  const theme = useTheme();
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="never"
      isNestedScrollingEnabled
      layout={{ flex: undefined, maxHeight: 160 }}
    >
      <ScrollViewContent>
        <Text fontSize={14} lineHeight={20} color={theme.secondary}>
          {props.text}
        </Text>
      </ScrollViewContent>
    </ScrollView>
  );
}

/** Long enough to see which option took the tap, as on web. */
const OPTION_SEND_DELAY_MS = 200;

/**
 * apps/mobile's PendingUserInputCard: what the agent asks, over the composer. A single choice goes
 * with one tap. It folds to a bar so the thread stays readable while the user thinks.
 */
export function PendingUserInputCard(props: {
  readonly threadRef: ScopedThreadRef;
  readonly request: ThreadPendingUserInput;
  readonly canOperate: boolean;
  /** Present while a run can be stopped; the card's Stop stands in for the composer's. */
  readonly onStop: (() => void) | null;
}) {
  const theme = useTheme();
  const m = useMessages();
  const { request, threadRef } = props;
  const { questions } = request;
  const [collapsed, setCollapsed] = useState(false);
  const drafts = userInputDrafts(useAtomValue(userInputDraftsAtom), threadRef, request);
  const responding = useAtomValue(respondingRequestsAtom)[request.requestId] === true;
  const answers = buildPendingUserInputAnswers(questions, drafts);
  const canRespond = request.responseCapability !== "not_resumable";
  const disabled = !canRespond || responding;
  const canSubmit = props.canOperate && !disabled;
  const parts = userInputQuestionParts(questions);
  const onlyQuestion = questions.length === 1 ? questions[0] : undefined;
  // One choice among several is the whole answer: the tap sends it.
  const tapSends =
    onlyQuestion !== undefined &&
    onlyQuestion.multiSelect !== true &&
    onlyQuestion.options.length > 0;
  // The user's own words go with the button beside them, unless choices have to go with them.
  const fieldSends =
    onlyQuestion !== undefined &&
    onlyQuestion.multiSelect !== true &&
    onlyQuestion.allowCustomAnswer !== false;
  const showsSubmit = !fieldSends && !(tapSends && onlyQuestion?.required !== false);
  const optionSend = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelOptionSend = () => {
    if (optionSend.current !== null) clearTimeout(optionSend.current);
    optionSend.current = null;
  };
  // Drops a tapped option's pending send when its question goes away; the card is keyed by request.
  useEffect(
    () => () => {
      if (optionSend.current !== null) clearTimeout(optionSend.current);
      optionSend.current = null;
    },
    [],
  );
  const submit = () => {
    cancelOptionSend();
    void submitUserInput(threadRef, request);
  };
  const selectOption = (question: ThreadUserInputQuestion, value: string) => {
    if (disabled) return;
    cancelOptionSend();
    selectUserInputOption(threadRef, request, question, value);
    if (tapSends && canSubmit) optionSend.current = setTimeout(submit, OPTION_SEND_DELAY_MS);
  };
  const stop =
    props.onStop === null ? null : (
      <Pressable
        onPress={() => {
          if (props.canOperate) props.onStop?.();
        }}
        layout={{ width: 36, height: 36, alignItems: "center", justifyContent: "center" }}
        style={{ background: theme.dangerBackground, cornerRadius: 18 }}
      >
        <Icon name="stop.fill" size={13} color={theme.danger} />
      </Pressable>
    );

  if (collapsed) {
    return (
      <View
        layout={{
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          paddingTop: 6,
          paddingBottom: 6,
          paddingLeft: 16,
          paddingRight: 6,
          borderWidth: 1,
        }}
        style={{ background: theme.cardAlt, cornerRadius: 26, borderColor: theme.border }}
      >
        <Pressable
          onPress={() => setCollapsed(false)}
          layout={{ flex: 1, minHeight: 40, flexDirection: "row", alignItems: "center", gap: 8 }}
        >
          <Text
            fontSize={14}
            fontWeight="medium"
            color={theme.foreground}
            numberOfLines={1}
            layout={{ flex: 1 }}
          >
            {markdownExcerpt(parts.questions[0]?.title ?? "")}
          </Text>
          <Icon name="chevron.up" size={12} color={theme.iconSubtle} />
        </Pressable>
        {stop}
      </View>
    );
  }

  return (
    <Card>
      {canRespond ? null : (
        <Text fontSize={14} lineHeight={20} color={theme.muted}>
          {m(NO_LONGER_AVAILABLE)}
        </Text>
      )}
      {questions.map((question, index) => {
        const draft = drafts[question.id];
        // As in the inbox: the question in large type, the context before it small, once.
        const part = parts.questions[index];
        const contexts = [index === 0 ? parts.context : null, part?.context ?? null];
        return (
          <View key={question.id} layout={{ gap: 10, paddingTop: index === 0 ? 0 : 8 }}>
            <View layout={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
              <View layout={{ flex: 1, minWidth: 0, gap: 4 }}>
                {contexts.map((context) =>
                  context === null ? null : (
                    <MessageMarkdown
                      key={context}
                      threadRef={threadRef}
                      text={context}
                      variant="context"
                    />
                  ),
                )}
                <MessageMarkdown
                  threadRef={threadRef}
                  text={part?.title ?? question.question}
                  variant="title"
                />
              </View>
              {index === 0 ? (
                <Pressable
                  onPress={() => setCollapsed(true)}
                  layout={{ width: 36, height: 36, alignItems: "center", justifyContent: "center" }}
                  style={{ background: theme.subtleStrong, cornerRadius: 18 }}
                >
                  <Icon name="chevron.down" size={13} color={theme.iconSubtle} />
                </Pressable>
              ) : null}
              {index === 0 ? stop : null}
            </View>
            <View layout={{ gap: 8 }}>
              {question.options.map((option) => {
                const value = option.value ?? option.label.trim();
                const selected = isPendingUserInputOptionSelected(question, draft, value);
                const description =
                  option.description !== option.label ? option.description : undefined;
                return (
                  <View key={value} layout={{ gap: 6 }}>
                    <Pressable
                      onPress={() => selectOption(question, value)}
                      layout={{
                        minHeight: 48,
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 12,
                        paddingLeft: 14,
                        paddingRight: 14,
                        paddingTop: 10,
                        paddingBottom: 10,
                        borderWidth: 1,
                      }}
                      style={{
                        background: selected ? `${theme.primary}1a` : theme.inputBackground,
                        cornerRadius: 16,
                        borderColor: selected ? theme.primary : theme.border,
                        opacity: responding ? 0.5 : 1,
                      }}
                    >
                      {question.multiSelect ? (
                        <View
                          layout={{
                            width: 20,
                            height: 20,
                            alignItems: "center",
                            justifyContent: "center",
                            borderWidth: 1,
                          }}
                          style={{
                            cornerRadius: 6,
                            borderColor: selected ? theme.primary : theme.tertiary,
                            ...(selected ? { background: theme.primary } : {}),
                          }}
                        >
                          {selected ? (
                            <Icon name="checkmark" size={12} color={theme.primaryForeground} />
                          ) : null}
                        </View>
                      ) : null}
                      <View layout={{ flex: 1, minWidth: 0, gap: 2 }}>
                        <Text fontSize={16} fontWeight="medium" color={theme.foreground}>
                          {option.label}
                        </Text>
                        {description ? (
                          <Text fontSize={14} lineHeight={20} color={theme.muted}>
                            {description}
                          </Text>
                        ) : null}
                      </View>
                    </Pressable>
                    {option.preview ? (
                      <View layout={{ paddingLeft: 14, paddingRight: 14 }}>
                        <MessageMarkdown threadRef={threadRef} text={option.preview} />
                      </View>
                    ) : null}
                  </View>
                );
              })}
            </View>
            {question.allowCustomAnswer !== false ? (
              <View layout={{ flexDirection: "row", alignItems: "flex-end", gap: 8 }}>
                <TextInput
                  multiline
                  defaultValue={draft?.customAnswer ?? ""}
                  placeholder={
                    question.options.length > 0
                      ? m(msg("Or answer in your own words"))
                      : m(msg("Type your answer"))
                  }
                  onTextChanged={(change) => {
                    cancelOptionSend();
                    setUserInputCustomAnswer(threadRef, request, question, change.text);
                  }}
                  layout={{
                    flex: 1,
                    minHeight: 48,
                    maxHeight: 140,
                    height: undefined,
                    paddingLeft: 14,
                    paddingRight: 14,
                    paddingTop: 12,
                    paddingBottom: 12,
                    borderWidth: 1,
                  }}
                  style={{
                    background: theme.inputBackground,
                    cornerRadius: 16,
                    borderColor: theme.inputBorder,
                  }}
                />
                {fieldSends ? (
                  <Pressable
                    onPress={() => {
                      if (canSubmit && answers !== null) submit();
                    }}
                    layout={{
                      width: 48,
                      height: 48,
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                    style={{
                      background:
                        canSubmit && answers !== null ? theme.primary : theme.subtleStrong,
                      cornerRadius: 24,
                    }}
                  >
                    <Icon
                      name="arrow.up"
                      size={18}
                      color={
                        canSubmit && answers !== null ? theme.primaryForeground : theme.iconSubtle
                      }
                    />
                  </Pressable>
                ) : null}
              </View>
            ) : null}
          </View>
        );
      })}
      {showsSubmit ? (
        <Button
          label={questions.length > 1 ? m(msg("Submit answers")) : m(msg("Submit answer"))}
          fullWidth
          tone={answers ? "primary" : "secondary"}
          disabled={!canSubmit || answers === null}
          onPress={submit}
        />
      ) : null}
      {request.dismissible ? (
        <Button
          label={m(msg("Dismiss question without answering"))}
          tone="text"
          fullWidth
          disabled={responding || !props.canOperate}
          onPress={() => void dismissUserInput(threadRef, request)}
        />
      ) : null}
      {props.canOperate ? null : (
        <Text fontSize={12} color={theme.tertiary}>
          {m(msg("This connection cannot submit answers."))}
        </Text>
      )}
    </Card>
  );
}
