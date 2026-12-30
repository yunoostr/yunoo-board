import { useGT, part, plural } from "gt-react";
import { Trash2Icon } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "../../ui/button";
import { Toggle, ToggleGroup } from "../../ui/toggle-group";

/** What the reader thinks of the pull request: a verdict, a word if they like, and the host it goes to. */
export function OpinionForm<Verdict extends string>({
  verdicts,
  value,
  onValueChange,
  field,
  tools,
  remarkCount,
  onDiscardRemarks,
  host,
  pending,
  submitDisabled,
  onSubmit,
  onCancel,
}: {
  readonly verdicts: ReadonlyArray<{ readonly value: Verdict; readonly label: string }>;
  readonly value: Verdict | null;
  readonly onValueChange: (value: Verdict) => void;
  readonly field: ReactNode;
  readonly tools: ReactNode;
  /** The remarks written on the code, which go with it. */
  readonly remarkCount: number;
  readonly onDiscardRemarks: () => void;
  /** Where it is published. */
  readonly host: string;
  readonly pending: boolean;
  readonly submitDisabled: boolean;
  readonly onSubmit: () => void;
  readonly onCancel: () => void;
}) {
  const gt = useGT();
  const chosen = verdicts.find((verdict) => verdict.value === value);
  return (
    <div className="flex flex-col gap-3 text-nd-body">
      {verdicts.length > 1 ? (
        <ToggleGroup
          aria-label={gt`Review verdict`}
          className="w-full *:flex-auto"
          disabled={pending}
          value={value === null ? [] : [value]}
          onValueChange={(next) => {
            const picked = verdicts.find((verdict) => verdict.value === next[0]);
            if (picked !== undefined) onValueChange(picked.value);
          }}
        >
          {verdicts.map((verdict) => (
            <Toggle key={verdict.value} value={verdict.value}>
              {verdict.label}
            </Toggle>
          ))}
        </ToggleGroup>
      ) : null}
      {field}
      {remarkCount > 0 ? (
        <div className="flex items-center gap-2 text-nd-text-muted">
          <span className="min-w-0 flex-1">
            {gt`${plural(
              { count: remarkCount },
              {
                one: part`${{ count: remarkCount }} remark on the code goes with it`,
                other: part`${{ count: remarkCount }} remarks on the code go with it`,
              },
            )}`}
          </span>
          <Button
            size="icon-xs"
            variant="ghost-muted"
            aria-label={gt`Discard pending line comments`}
            disabled={pending}
            onClick={onDiscardRemarks}
          >
            <Trash2Icon aria-hidden />
          </Button>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-32 flex-1 text-xs text-nd-text-muted">
          {gt`Published on ${{ host }} in your name`}
        </span>
        {tools}
        <Button size="sm" variant="ghost" onClick={onCancel}>
          {gt`Cancel`}
        </Button>
        <Button size="sm" disabled={submitDisabled} onClick={onSubmit}>
          {pending ? gt`Submitting...` : (chosen?.label ?? gt`Submit review`)}
        </Button>
      </div>
    </div>
  );
}
