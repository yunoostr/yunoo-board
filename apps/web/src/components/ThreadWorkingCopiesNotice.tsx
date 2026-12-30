import {
  type WorkingCopiesOutcome,
  workingCopiesWords,
} from "@yunoo/client-runtime/state/thread-deletion";
import { T, useMessages } from "gt-react";
import { type ReactNode, Suspense, use, useState } from "react";

import { cn } from "~/lib/utils";
import { Checkbox } from "./ui/checkbox";

interface NoticeProps {
  readonly outcome: Promise<WorkingCopiesOutcome>;
  readonly several: boolean;
  /** Whether a thread is known to have a copy, so its line has a place before the answer. */
  readonly expected: boolean;
  /** Whether a copy may go without being chosen, which holds before the answer too. */
  readonly automatic: boolean;
  readonly onDeleteCopiesChange: (deleteCopies: boolean) => void;
}

/** What becomes of the working copies, in the question that deletes their threads. */
export function ThreadWorkingCopiesNotice(props: NoticeProps) {
  return (
    <div
      aria-live="polite"
      className={cn(
        "mt-1 flex flex-col gap-3 text-left text-sm empty:hidden",
        // Room for the answer: the buttons must not move under the pointer when it arrives.
        props.expected && (props.several ? "min-h-34" : "min-h-16"),
      )}
      data-slot="working-copies-notice"
    >
      <Suspense
        fallback={
          props.expected ? (
            <Line
              title={
                props.several ? (
                  <T>Checking the working copies…</T>
                ) : (
                  <T>Checking the working copy…</T>
                )
              }
              detail={
                props.automatic && (
                  <T>
                    Deleted too if a last check finds all work was sent. Files Git ignores, such as
                    .env, go too.
                  </T>
                )
              }
            />
          ) : null
        }
      >
        <Answer {...props} />
      </Suspense>
    </div>
  );
}

function Line({ title, detail }: { readonly title: ReactNode; readonly detail?: ReactNode }) {
  return (
    <span>
      <span className="block font-medium text-foreground">{title}</span>
      {detail && <span className="block text-muted-foreground">{detail}</span>}
    </span>
  );
}

function Answer({ outcome, several, expected, onDeleteCopiesChange }: NoticeProps) {
  const m = useMessages();
  const { goes, undecided, optional, stays } = workingCopiesWords(use(outcome), several, m);
  const [checked, setChecked] = useState(false);
  if (goes === null && undecided === null && optional === null && stays === null)
    return expected ? (
      <Line
        title={<T>No working copy left</T>}
        detail={<T>It was already deleted from this machine.</T>}
      />
    ) : null;
  return (
    <>
      {goes && <Line title={goes.title} detail={goes.details} />}
      {undecided && <Line title={undecided.title} detail={undecided.details} />}
      {optional && (
        <label className="flex cursor-pointer items-start gap-2.5">
          <Checkbox
            checked={checked}
            className="mt-0.5"
            onCheckedChange={(next) => {
              setChecked(next);
              onDeleteCopiesChange(next);
            }}
          />
          <Line title={optional.title} detail={optional.details} />
        </label>
      )}
      {stays && (
        <Line
          title={stays.title}
          detail={stays.details.map((detail) => (
            <span key={detail} className="block">
              {detail}
            </span>
          ))}
        />
      )}
    </>
  );
}
