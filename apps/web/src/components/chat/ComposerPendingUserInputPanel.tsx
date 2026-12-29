import { type RuntimeRequestId, type ScopedThreadRef } from "@yunoo/contracts";
import { markdownProseDirection, textDirection } from "~/textDirection";
import { useGT } from "gt-react";
import {
  memo,
  use,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { BackgroundThreadContext } from "./backgroundThread";
import { markdownExcerpt } from "@yunoo/shared/markdownExcerpt";
import { ChevronDownIcon } from "lucide-react";
import { useBotsOf } from "~/state/bots";
import { useThreadShell } from "~/state/entities";
import { BotFace } from "../bots/BotFace";
import { Button } from "../ui/button";
import { useStableCallback } from "~/hooks/useStableCallback";
import { type PendingUserInput } from "../../session-logic";
import { userInputQuestionParts } from "@yunoo/client-runtime/state/inbox";
import type { PendingUserInputDraftAnswer } from "@yunoo/client-runtime/state/pending-user-input";
import { derivePendingUserInputProgress } from "../../pendingUserInput";
import { CheckboxMark } from "../ui/checkbox";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import { Kbd } from "../ui/kbd";
import { cn, isMacPlatform } from "~/lib/utils";
import { isEditableFocused } from "~/lib/editableFocus";
import { isInSideChatPane } from "~/lib/sideChatPane";
import { ComposerBanner } from "./ComposerBanner";
import ChatMarkdown from "../ChatMarkdown";

interface PendingUserInputPanelProps {
  pendingUserInputs: PendingUserInput[];
  cwd: string | undefined;
  threadRef: ScopedThreadRef;
  disabled?: boolean;
  respondingRequestIds: RuntimeRequestId[];
  answers: Record<string, PendingUserInputDraftAnswer>;
  questionIndex: number;
  /** False when the option could not be taken; the panel then neither selects nor advances. */
  onToggleOption: (questionId: string, optionValue: string) => boolean;
  onAdvance: () => void;
  onDismiss: (requestId: RuntimeRequestId) => void;
}

export const ComposerPendingUserInputPanel = memo(function ComposerPendingUserInputPanel({
  pendingUserInputs,
  cwd,
  threadRef,
  disabled = false,
  respondingRequestIds,
  answers,
  questionIndex,
  onToggleOption,
  onAdvance,
  onDismiss,
}: PendingUserInputPanelProps) {
  if (pendingUserInputs.length === 0) return null;
  const activePrompt = pendingUserInputs[0];
  if (!activePrompt) return null;

  return (
    <ComposerPendingUserInputCard
      key={activePrompt.requestId}
      prompt={activePrompt}
      cwd={cwd}
      threadRef={threadRef}
      disabled={disabled}
      isResponding={respondingRequestIds.includes(activePrompt.requestId)}
      answers={answers}
      questionIndex={questionIndex}
      onToggleOption={onToggleOption}
      onAdvance={onAdvance}
      onDismiss={onDismiss}
    />
  );
});

const ComposerPendingUserInputCard = memo(function ComposerPendingUserInputCard({
  prompt,
  cwd,
  threadRef,
  disabled,
  isResponding,
  answers,
  questionIndex,
  onToggleOption,
  onAdvance,
  onDismiss,
}: {
  prompt: PendingUserInput;
  cwd: string | undefined;
  threadRef: ScopedThreadRef;
  disabled: boolean;
  isResponding: boolean;
  answers: Record<string, PendingUserInputDraftAnswer>;
  questionIndex: number;
  onToggleOption: (questionId: string, optionValue: string) => boolean;
  onAdvance: () => void;
  onDismiss: (requestId: RuntimeRequestId) => void;
}) {
  const gt = useGT();
  const botId = useThreadShell(threadRef)?.source.botId ?? null;
  const { bots } = useBotsOf(botId === null ? null : threadRef.environmentId);
  const bot = bots.find((candidate) => candidate.id === botId);
  // Message-mode requests remain answerable after their provider turn ends.
  const canRespond = prompt.responseCapability !== "not_resumable";
  const responseDisabled = disabled || isResponding || !canRespond;
  const autoAdvanceTimerRef = useRef<number | null>(null);
  const advance = useStableCallback(onAdvance);
  const [optimisticSingleSelect, setOptimisticSingleSelect] = useState<{
    questionId: string;
    optionValue: string;
  } | null>(null);
  const [collapsedQuestionId, setCollapsedQuestionId] = useState<string | null>(null);
  // Keep question identity stable for its shortcut listener.
  const progress = derivePendingUserInputProgress(prompt.questions, answers, questionIndex);
  const activeQuestion = progress.activeQuestion;
  const customAnswerActive = progress.customAnswer.trim().length > 0;
  // Read before later hooks to preserve the question's compiler cache.
  const draftSelectedOptions = activeQuestion?.options.map(
    (option) =>
      !customAnswerActive && progress.selectedOptionValues.includes(option.value ?? option.label),
  );
  const isCollapsed = collapsedQuestionId !== null && collapsedQuestionId === activeQuestion?.id;

  if (
    optimisticSingleSelect &&
    activeQuestion &&
    !activeQuestion.multiSelect &&
    (optimisticSingleSelect.questionId !== activeQuestion.id ||
      (!customAnswerActive &&
        progress.selectedOptionValues.includes(optimisticSingleSelect.optionValue)))
  ) {
    setOptimisticSingleSelect(null);
  }

  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- clears the auto-advance timer when the question changes, input is disabled, or the panel unmounts
  useEffect(() => {
    const clearAutoAdvance = () => {
      if (autoAdvanceTimerRef.current !== null) {
        window.clearTimeout(autoAdvanceTimerRef.current);
        autoAdvanceTimerRef.current = null;
      }
    };
    if (disabled || activeQuestion?.id === undefined) clearAutoAdvance();
    return clearAutoAdvance;
  }, [activeQuestion?.id, disabled]);

  const handleOptionSelection = (questionId: string, optionValue: string) => {
    if (disabled || isResponding) return;
    if (activeQuestion?.multiSelect) {
      onToggleOption(questionId, optionValue);
      return;
    }
    if (!onToggleOption(questionId, optionValue)) return;
    setOptimisticSingleSelect({ questionId, optionValue });
    if (autoAdvanceTimerRef.current !== null) {
      window.clearTimeout(autoAdvanceTimerRef.current);
    }
    autoAdvanceTimerRef.current = window.setTimeout(() => {
      autoAdvanceTimerRef.current = null;
      advance();
    }, 200);
  };

  const selectOptionFromShortcut = useEffectEvent(handleOptionSelection);
  const backgroundThread = use(BackgroundThreadContext);
  const shortcutOptionCount =
    activeQuestion && !responseDisabled && !isCollapsed && !backgroundThread
      ? Math.min(activeQuestion.options.length, 9)
      : 0;
  const answerBoxFocused = useSyncExternalStore(subscribeToDocumentFocus, isAnswerBoxFocused);
  const shortcutBadgePrefix =
    shortcutOptionCount > 0 && answerBoxFocused
      ? isMacPlatform(navigator.platform)
        ? "⌥"
        : "Alt+"
      : "";

  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- subscribes a document keydown listener for digit shortcuts while a question is answerable
  useEffect(() => {
    if (!activeQuestion || shortcutOptionCount === 0) return;
    const handler = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const target = event.target;
      if (isInSideChatPane(target)) return;
      // Focus starts in the answer box, where a bare digit types, so a modifier selects there.
      let digit: number;
      if (isComposerEditorElement(target)) {
        digit = answerBoxShortcutDigit(event);
      } else {
        if (event.metaKey || event.ctrlKey || event.altKey) return;
        if (isEditableFocused(target)) return;
        if (
          target instanceof HTMLElement &&
          target.closest(
            '[role="dialog"], [aria-modal="true"], [role="menu"], [role="combobox"], [data-slot$="popup"]',
          )
        ) {
          return;
        }
        digit = Number.parseInt(event.key, 10);
      }
      if (Number.isNaN(digit) || digit < 1 || digit > 9) return;
      const optionIndex = digit - 1;
      if (optionIndex >= activeQuestion.options.length) return;
      const option = activeQuestion.options[optionIndex];
      if (!option) return;
      event.preventDefault();
      if (event.repeat) return;
      selectOptionFromShortcut(activeQuestion.id, option.value ?? option.label);
    };
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, [activeQuestion, shortcutOptionCount]);

  if (!activeQuestion) {
    return null;
  }

  const promptDirection = markdownProseDirection(
    prompt.questions
      .flatMap((question) => [
        question.header,
        question.question,
        ...question.options.flatMap((option) => [option.label, option.description ?? ""]),
      ])
      .join(" "),
  );
  const questionTextAlign = promptDirection === "rtl" ? "text-right" : "text-left";
  // As in the inbox: the question in large type, the context before it small, once.
  const parts = userInputQuestionParts(prompt.questions);
  const activePart = parts.questions.find((part) => part.id === activeQuestion.id);
  const activeTitle = activePart?.title ?? activeQuestion.question;
  const activeContext = [parts.context, activePart?.context ?? null]
    .filter((text) => text !== null)
    .join("\n\n");

  const face = (size: number) =>
    bot === undefined ? null : (
      <BotFace environmentId={threadRef.environmentId} bot={bot} size={size} state="waiting" />
    );

  return (
    <Collapsible
      dir={promptDirection}
      open={!isCollapsed}
      role="group"
      aria-label={markdownExcerpt(activeTitle)}
      className="relative"
      data-pending-user-input-options={shortcutOptionCount > 0 ? shortcutOptionCount : undefined}
      onOpenChange={(open) => {
        setCollapsedQuestionId(open ? null : activeQuestion.id);
      }}
    >
      {isCollapsed ? (
        <div className="flex min-h-9 items-center gap-2 ps-3 pe-20">
          {face(20)}
          <span
            className={cn("min-w-0 flex-1 truncate text-sm font-medium", questionTextAlign)}
            dir={markdownProseDirection(activeTitle)}
          >
            {markdownExcerpt(activeTitle)}
          </span>
        </div>
      ) : null}
      {/* One trigger in both states, so the keyboard keeps its place. */}
      <div className="absolute end-1.5 top-1.5 z-1 flex items-center rounded-md bg-(--chat-composer-attached-surface)">
        {prompt.questions.length > 1 ? (
          <ComposerBanner.Count>
            {questionIndex + 1}/{prompt.questions.length}
          </ComposerBanner.Count>
        ) : null}
        <CollapsibleTrigger
          render={<Button size="icon-xs" variant="ghost" />}
          aria-label={
            isCollapsed
              ? gt`Show the question and its options`
              : gt`Hide the question and its options`
          }
          title={
            isCollapsed
              ? gt`Show the question and its options`
              : gt`Hide the question and its options`
          }
          data-pending-user-input-toggle={isCollapsed ? "collapsed" : "expanded"}
        >
          <ChevronDownIcon className={cn("size-3.5", isCollapsed && "rotate-180")} />
        </CollapsibleTrigger>
        {prompt.dismissible ? (
          <ComposerBanner.Dismiss
            aria-label={gt`Dismiss question without answering`}
            title={gt`Dismiss question without answering`}
            disabled={isResponding}
            data-pending-user-input-dismiss
            onClick={() => onDismiss(prompt.requestId)}
          />
        ) : null}
      </div>
      <CollapsiblePanel>
        <ComposerBanner.Scroll>
          <div className="px-3 pt-2.5 pb-2 wrap-anywhere">
            <div className="flex items-start gap-3">
              {face(32)}
              <div className="min-w-0 flex-1 pe-16 pt-0.5">
                {activeContext === "" ? null : (
                  <ChatMarkdown
                    text={activeContext}
                    cwd={cwd}
                    threadRef={threadRef}
                    lineBreaks
                    className={cn("text-sm text-muted-foreground", questionTextAlign)}
                  />
                )}
                <ChatMarkdown
                  text={activeTitle}
                  cwd={cwd}
                  threadRef={threadRef}
                  lineBreaks
                  className={cn(
                    "text-base font-semibold text-pretty text-foreground",
                    activeContext !== "" && "mt-0.5",
                    questionTextAlign,
                  )}
                />
              </div>
            </div>
            <div className="mt-3 flex flex-col gap-1.5">
              {activeQuestion.options.map((option, index) => {
                const optionValue = option.value ?? option.label;
                const isOptimisticallySelected =
                  optimisticSingleSelect?.questionId === activeQuestion.id &&
                  optimisticSingleSelect.optionValue === optionValue;
                const isSelected =
                  isOptimisticallySelected || draftSelectedOptions?.[index] === true;
                // The preview sits outside the button: it can hold links, and a click on a single-select option advances.
                return (
                  <div
                    key={`${activeQuestion.id}:${optionValue}`}
                    className={cn(
                      "rounded-lg border bg-background/40 transition-colors",
                      isSelected ? "border-foreground/50 bg-accent/60" : "border-border/70",
                      disabled || isResponding
                        ? "opacity-50"
                        : !isSelected && "hover:border-border hover:bg-accent/60",
                    )}
                  >
                    <button
                      type="button"
                      aria-pressed={isSelected}
                      aria-keyshortcuts={
                        index < shortcutOptionCount
                          ? `${shortcutBadgePrefix === "" ? "" : "Alt+"}${index + 1}`
                          : undefined
                      }
                      disabled={disabled || isResponding}
                      onClick={() => {
                        handleOptionSelection(activeQuestion.id, optionValue);
                      }}
                      className={cn(
                        questionTextAlign,
                        "flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-ring",
                        disabled || isResponding ? "cursor-not-allowed" : "cursor-pointer",
                      )}
                    >
                      {activeQuestion.multiSelect ? (
                        <CheckboxMark checked={isSelected} variant="contrast" />
                      ) : null}
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium" dir={textDirection(option.label)}>
                          {option.label}
                        </span>
                        {option.description && option.description !== option.label ? (
                          <span
                            className="block text-xs/4.5 text-muted-foreground"
                            dir={textDirection(option.description)}
                          >
                            {option.description}
                          </span>
                        ) : null}
                      </span>
                      {index < 9 ? <Kbd>{`${shortcutBadgePrefix}${index + 1}`}</Kbd> : null}
                    </button>
                    {option.preview ? (
                      <ChatMarkdown
                        text={option.preview}
                        cwd={cwd}
                        threadRef={threadRef}
                        lineBreaks
                        className="px-3 pb-2 text-xs text-foreground/70"
                      />
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        </ComposerBanner.Scroll>
      </CollapsiblePanel>
    </Collapsible>
  );
});

function isComposerEditorElement(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    !isInSideChatPane(target) &&
    target.closest('[data-testid="composer-editor"]') !== null
  );
}

function subscribeToDocumentFocus(onChange: () => void) {
  document.addEventListener("focusin", onChange);
  document.addEventListener("focusout", onChange);
  return () => {
    document.removeEventListener("focusin", onChange);
    document.removeEventListener("focusout", onChange);
  };
}

function isAnswerBoxFocused(): boolean {
  return isComposerEditorElement(document.activeElement);
}

// Option+digit, plus Control+digit on macOS; the digit comes from event.code. Numpad is excluded
// (Alt+numpad enters character codes on Windows). On macOS, Option+digit that types printable
// ASCII (UK `#`, German `[`) keeps typing; AZERTY Alt+Digit1 reports `&` off macOS and still picks.
function answerBoxShortcutDigit(event: globalThis.KeyboardEvent): number {
  if (event.metaKey || event.shiftKey) return Number.NaN;
  const isMac = isMacPlatform(navigator.platform);
  const optionDigit = event.altKey && !event.ctrlKey;
  const controlDigit = event.ctrlKey && !event.altKey && isMac;
  if (!optionDigit && !controlDigit) return Number.NaN;
  if (optionDigit && isMac && /^[!-/:-~]$/.test(event.key)) return Number.NaN;
  const match = /^Digit([1-9])$/.exec(event.code);
  return match ? Number(match[1]) : Number.NaN;
}
