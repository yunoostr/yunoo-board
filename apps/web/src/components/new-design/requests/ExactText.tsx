import {
  type ApprovalTextPart,
  approvalTextParts,
} from "@yunoo/client-runtime/state/thread-requests";
import { part, plural, T, useGT, useLocale } from "gt-react";
import { type ReactNode, useState } from "react";

import { cn } from "~/lib/utils";
import { REQUEST_LINK_CLASS } from "./RequestCard";
import { useClipped } from "./useClipped";

const WHOLE = {
  length: Number.POSITIVE_INFINITY,
  namedRuns: Number.POSITIVE_INFINITY,
  tailLength: 0,
  tailNamedRuns: 0,
};

/** The parts of each line: a line break only ever falls inside a part that is drawn as it is. */
function linesOf(parts: ReadonlyArray<ApprovalTextPart>) {
  const lines: Array<Array<ApprovalTextPart>> = [[]];
  for (const piece of parts) {
    if (piece.named) {
      lines.at(-1)?.push(piece);
      continue;
    }
    piece.text.split("\n").forEach((text, index) => {
      if (index > 0) lines.push([]);
      if (text !== "") lines.at(-1)?.push({ text });
    });
  }
  return lines;
}

function Lines({
  parts,
  numbered,
}: {
  readonly parts: ReadonlyArray<ApprovalTextPart>;
  readonly numbered: boolean;
}) {
  return linesOf(parts).map((line, index) => (
    // oxlint-disable-next-line react/no-array-index-key -- lines never reorder and two may read alike
    <span key={index} className="flex pe-3.5">
      {numbered ? (
        <span aria-hidden className="w-9 shrink-0 pe-3 text-end text-nd-text-faint select-none">
          {index + 1}
        </span>
      ) : null}
      <span className={cn("min-w-0 flex-1 whitespace-pre-wrap", !numbered && "ps-3.5")}>
        {line.length === 0
          ? " "
          : line.map((piece, at) =>
              piece.named ? (
                <span
                  // oxlint-disable-next-line react/no-array-index-key -- parts never reorder and two may read alike
                  key={at}
                  className="rounded-xs bg-warning-surface text-warning-foreground"
                >
                  {piece.text}
                </span>
              ) : (
                piece.text
              ),
            )}
      </span>
    </span>
  ));
}

/**
 * The text an approval lets through, as it will run: whole, line by line and in order. Characters
 * a screen would not draw are shown by name. A text too long to lay out at once shows its start and
 * its end, says how much is missing between them, and opens in full.
 */
export function ExactText({
  text,
  kind,
  author,
  boxClassName,
}: {
  readonly text: string;
  /** What the text is, for one that is not lines to run: "File to read". */
  readonly kind?: string | undefined;
  /** Who wrote it. */
  readonly author?: ReactNode;
  /** How tall it may grow before it scrolls. */
  readonly boxClassName?: string | undefined;
}) {
  const gt = useGT();
  const locale = useLocale();
  const [whole, setWhole] = useState(false);
  const { parts, tail, hiddenLength } = approvalTextParts(text, whole ? WHOLE : undefined);
  const { clipped, ref } = useClipped();
  const count = text.split("\n").length;
  const cut = hiddenLength > 0;
  const hidden = hiddenLength.toLocaleString(locale);
  return (
    <div data-approval-detail={cut ? "cut" : "complete"}>
      <p className="flex justify-between gap-3 px-3.5 py-2 text-xs text-nd-text-faint @max-[470px]:flex-wrap">
        <span>
          {kind ??
            gt`${plural(
              { count },
              { one: part`${{ count }} line`, other: part`${{ count }} lines, in this order` },
            )}`}
        </span>
        {author === undefined ? null : <span>{author}</span>}
      </p>
      <pre
        ref={ref}
        tabIndex={0}
        aria-label={gt`The exact text`}
        // A ligature draws two signs as one: what is allowed is read sign by sign.
        style={{ fontVariantLigatures: "none" }}
        className={cn(
          "overflow-y-auto border-t border-nd-line bg-nd-hover pt-2 pb-2.5 font-mono text-xs leading-5 text-nd-text select-text! wrap-anywhere [scrollbar-width:thin] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
          boxClassName,
        )}
      >
        <Lines parts={parts} numbered={count > 1} />
        {cut ? (
          <>
            <span className="my-2 block border-y border-nd-line bg-warning-surface px-3.5 py-1.5 font-sans text-warning-foreground">
              {gt`${plural(
                { count: hiddenLength },
                {
                  one: part`… ${{ hidden }} character in the middle is not shown.`,
                  other: part`… ${{ hidden }} characters in the middle are not shown.`,
                },
              )} The text ends with:`}
            </span>
            <Lines parts={tail} numbered={false} />
          </>
        ) : null}
      </pre>
      {clipped || cut ? (
        <p className="flex flex-wrap gap-x-3 border-t border-nd-line px-3.5 py-1.5 text-xs text-nd-text-muted">
          {clipped ? <T>Scroll to read all of it.</T> : null}
          {cut ? (
            <button
              type="button"
              className={cn(REQUEST_LINK_CLASS, "text-xs text-nd-text underline")}
              onClick={() => setWhole(true)}
            >
              <T>Show the whole text</T>
            </button>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}
