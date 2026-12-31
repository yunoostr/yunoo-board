import {
  isPendingUserInputOptionSelected,
  type PendingUserInputDraftAnswer,
} from "@yunoo/client-runtime/state/pending-user-input";
import { isRecommendedOption, optionTitle } from "@yunoo/client-runtime/state/inbox";
import type { OrchestrationV2UserInputQuestion } from "@yunoo/contracts";
import { T } from "gt-react";
import { CheckIcon } from "~/icons";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";
import { Spinner } from "../../ui/spinner";
import { useDigitShortcuts, usePressGuard } from "./pressGuard";

export interface RequestChoice {
  readonly key: string;
  readonly label: string;
  readonly description: string | null;
  /** A quiet word at the end of the row. */
  readonly note?: ReactNode;
  readonly selected: boolean;
}

/**
 * Numbered answers: a click or the number picks one. `multiple` draws boxes to check, and the
 * number at the end of the row. Give it a new key with each question, so a press meant for the last
 * one never answers this one.
 */
export function RequestChoices({
  choices,
  multiple = false,
  disabled,
  label,
  shortcuts,
  sending = null,
  underTitle = false,
  onPick,
}: {
  readonly choices: ReadonlyArray<RequestChoice>;
  readonly multiple?: boolean;
  readonly disabled: boolean;
  /** Names the group for screen readers: the question. */
  readonly label: string;
  /** Set when the page listens to the numbers itself: how many work, and what to hold with them. */
  readonly shortcuts?: { readonly count: number; readonly prefix: string };
  /** The choice on its way: it turns, and the others step back. */
  readonly sending?: number | null;
  /** The words start under a title that has a bot's face before it. */
  readonly underTitle?: boolean;
  readonly onPick: (index: number) => void;
}) {
  const isMeant = usePressGuard();
  useDigitShortcuts(shortcuts === undefined ? choices.length : 0, (index) => {
    if (!disabled && isMeant()) onPick(index);
  });
  const numbersAtEnd = multiple || (shortcuts !== undefined && shortcuts.prefix !== "");
  return (
    <div role="group" aria-label={label} className="@container divide-y divide-nd-line">
      {choices.map((choice, index) => {
        const number = index < (shortcuts?.count ?? 9) ? String(index + 1) : null;
        return (
          <button
            key={choice.key}
            type="button"
            aria-pressed={choice.selected}
            aria-keyshortcuts={number ?? undefined}
            disabled={disabled}
            onClick={(event) => {
              if (isMeant(event)) onPick(index);
            }}
            className={cn(
              "flex min-h-11 w-full cursor-pointer items-center px-3.5 py-2.5 text-start text-nd-body text-nd-text outline-none hover:bg-nd-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:cursor-default disabled:hover:bg-transparent @max-[470px]:flex-wrap @max-[470px]:gap-y-0",
              underTitle ? "gap-3" : "gap-2.5",
              sending !== null && "transition-opacity duration-150",
              sending !== null && sending !== index && "opacity-45",
            )}
          >
            <kbd
              className={cn(
                "flex size-5 shrink-0 items-center justify-center rounded-md border border-nd-line-selected font-sans text-2xs leading-none text-nd-text-muted",
                underTitle && "mx-1.5",
                choice.selected && "border-nd-text bg-nd-text text-nd-panel",
                sending === index && "border-transparent bg-transparent text-nd-text",
              )}
            >
              {sending === index ? (
                <Spinner aria-hidden className="size-3.5" />
              ) : choice.selected ? (
                <CheckIcon aria-hidden className="size-3" />
              ) : multiple ? null : (
                index + 1
              )}
            </kbd>
            <span
              className={cn(
                "shrink-0 font-medium wrap-anywhere @max-[470px]:min-w-0 @max-[470px]:flex-1 @max-[470px]:shrink @min-[471px]:max-w-1/2",
                !underTitle && "min-w-31",
              )}
            >
              {choice.label}
            </span>
            <span className="min-w-0 flex-1 text-nd-text-muted wrap-anywhere empty:hidden @max-[470px]:order-last @max-[470px]:basis-full @max-[470px]:ps-7.5">
              {choice.description}
            </span>
            {choice.note === undefined && !(numbersAtEnd && number !== null) ? null : (
              <span className="ms-auto shrink-0 text-xs text-nd-text-faint tabular-nums">
                {choice.note}
                {numbersAtEnd && number !== null ? (
                  <span className="ms-2">
                    {shortcuts?.prefix}
                    {number}
                  </span>
                ) : null}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** The options of a bot's question as numbered answers, the one it recommends said so. */
export const questionChoices = (
  question: OrchestrationV2UserInputQuestion,
  draft: PendingUserInputDraftAnswer | undefined,
): ReadonlyArray<RequestChoice> =>
  question.options.map((option) => ({
    key: option.value ?? option.label,
    label: optionTitle(option.label),
    description: option.description === option.label ? null : option.description,
    ...(isRecommendedOption(option.label) ? { note: <T>Recommended</T> } : {}),
    selected: isPendingUserInputOptionSelected(question, draft, option.value ?? option.label),
  }));
