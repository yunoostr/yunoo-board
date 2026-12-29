import type { ScopedThreadRef } from "@yunoo/contracts";

import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import type { PendingUserInput } from "../../session-logic";
import ChatMarkdown from "../ChatMarkdown";
import { CheckboxMark } from "../ui/checkbox";
import { Kbd } from "../ui/kbd";

type Question = Pick<PendingUserInput["questions"][number], "id" | "options"> & {
  readonly multiSelect?: boolean | undefined;
};

interface QuestionPlace {
  readonly align: string;
  readonly cwd: string | undefined;
  /** The thread that asks, which the links and files of the question belong to. */
  readonly threadRef: ScopedThreadRef;
}

/** What a bot asks: the context small, then the question. */
export function QuestionText(
  props: QuestionPlace & {
    readonly context: string;
    readonly title: string;
    readonly titleClassName: string;
  },
) {
  return (
    <>
      {props.context === "" ? null : (
        <ChatMarkdown
          text={props.context}
          cwd={props.cwd}
          threadRef={props.threadRef}
          lineBreaks
          className={cn("text-sm text-muted-foreground", props.align)}
        />
      )}
      <ChatMarkdown
        text={props.title}
        cwd={props.cwd}
        threadRef={props.threadRef}
        lineBreaks
        className={cn(
          "text-pretty text-foreground",
          props.titleClassName,
          props.context !== "" && "mt-0.5",
          props.align,
        )}
      />
    </>
  );
}

/** The answers a question offers, one per line, each with all it says. */
export function QuestionOptions(
  props: QuestionPlace & {
    readonly question: Question;
    /** One for each option. */
    readonly selected: ReadonlyArray<boolean>;
    readonly disabled: boolean;
    /** The digits that pick the first options, where the page has them. */
    readonly shortcuts?: { readonly count: number; readonly prefix: string };
    readonly className?: string;
    readonly onSelect: (optionValue: string) => void;
  },
) {
  const { question, disabled, shortcuts } = props;
  return (
    <div className={cn("flex flex-col gap-1.5", props.className)}>
      {question.options.map((option, index) => {
        const optionValue = option.value ?? option.label;
        const isSelected = props.selected[index] === true;
        // The preview sits outside the button: it can hold links, and a click on a single-select option advances.
        return (
          <div
            key={`${question.id}:${optionValue}`}
            className={cn(
              "rounded-lg border bg-background/40 transition-colors",
              isSelected ? "border-foreground/50 bg-accent/60" : "border-border/70",
              disabled ? "opacity-50" : !isSelected && "hover:border-border hover:bg-accent/60",
            )}
          >
            <button
              type="button"
              aria-pressed={isSelected}
              aria-keyshortcuts={
                shortcuts !== undefined && index < shortcuts.count
                  ? `${shortcuts.prefix === "" ? "" : "Alt+"}${index + 1}`
                  : undefined
              }
              disabled={disabled}
              onClick={() => props.onSelect(optionValue)}
              className={cn(
                props.align,
                "flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-ring",
                disabled ? "cursor-not-allowed" : "cursor-pointer",
              )}
            >
              {question.multiSelect ? (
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
              {shortcuts !== undefined && index < 9 ? (
                <Kbd>{`${shortcuts.prefix}${index + 1}`}</Kbd>
              ) : null}
            </button>
            {option.preview ? (
              <ChatMarkdown
                text={option.preview}
                cwd={props.cwd}
                threadRef={props.threadRef}
                lineBreaks
                className="px-3 pb-2 text-xs text-foreground/70"
              />
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
