import type { DesignElements } from "@yunoo/client-runtime/state/design";
import {
  type AtomCommandResult,
  isAtomCommandOutcomeUnknown,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import {
  type DesignCommentedElement,
  type DesignCommentRow,
  DesignError,
  type DesignTarget,
  type EnvironmentId,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { useState } from "react";

import { isEditableFocused } from "~/lib/editableFocus";
import { randomUUID } from "~/lib/utils";
import { designEnvironment } from "~/state/design";
import { useServerConfigs } from "~/state/entities";
import { useEnvironmentQuery } from "~/state/query";
import { useAtomCommand } from "~/state/use-atom-command";

import type { useDesignFile } from "../useDesignFile";
import { pastDesign } from "../useDesignHistory";

const isDesignError = Schema.is(DesignError);
/** Waits between two tries whose answer was lost, in milliseconds. The person then decides. */
const RETRY_WAITS = [500, 1500, 4000, 8000];
const NO_ROWS: ReadonlyArray<DesignCommentRow> = [];
const NO_ELEMENTS: DesignElements = new Map();

export const reviewKey = ({ messageId, elementId }: DesignCommentedElement) =>
  `${messageId}:${elementId}`;

/** The same request again after a lost answer: the server does it once. */
async function untilAnswered<A, E>(
  attempt: () => Promise<AtomCommandResult<A, E>>,
): Promise<{ readonly value: A } | ReviewFailure> {
  for (let lost = 0; ; lost++) {
    const result = await attempt();
    if (result._tag === "Success") return { value: result.value };
    const error = isAtomCommandOutcomeUnknown(result) ? null : squashAtomCommandFailure(result);
    if (isDesignError(error)) return "refused";
    const wait = RETRY_WAITS[lost];
    if (wait === undefined) return "lost";
    await new Promise((resolve) => setTimeout(resolve, wait));
  }
}

/** `lost`: no answer, so it may be done. */
export type ReviewFailure = "refused" | "lost";

/** What bots did about the comments of a design, and what the person decides about it. */
export function useDesignReview({
  environmentId,
  target,
  design,
  isCovered,
  onOpen,
}: {
  readonly environmentId: EnvironmentId;
  readonly target: DesignTarget;
  readonly design: ReturnType<typeof useDesignFile>;
  /** The history is open: one panel at a time. */
  readonly isCovered: boolean;
  /** To put the history away. */
  readonly onOpen: () => void;
}) {
  const isKnown =
    useServerConfigs().get(environmentId)?.environment.capabilities.designCommentWork === true;
  const [wantsOpen, setWantsOpen] = useState(false);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [wantsBefore, setWantsBefore] = useState(false);
  const [work, setWork] = useState<"undo" | "keep" | null>(null);
  const [failure, setFailure] = useState<ReviewFailure | null>(null);
  /** Those the server would not take back. */
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());

  const query = useEnvironmentQuery(
    isKnown ? designEnvironment.commentWork({ environmentId, input: { target } }) : null,
  );
  const rows = query.data?.rows ?? NO_ROWS;
  const present = design.elements ?? NO_ELEMENTS;
  const isOpen = wantsOpen && !isCovered && rows.length > 0 && design.elements !== null;

  const openRow = isOpen ? (rows.find((row) => reviewKey(row) === openKey) ?? null) : null;
  // Before all of it: before the first change that still stands.
  const first = rows.reduce<DesignCommentRow["before"]>(
    (found, { before }) =>
      before !== null && (found === null || before.revision < found.revision) ? before : found,
    null,
  );
  const isAsked = isOpen && wantsBefore && first !== null;
  const versionOf = (before: DesignCommentRow["before"]) =>
    before === null
      ? null
      : designEnvironment.version({ environmentId, input: { target, ...before } });
  const whole = useEnvironmentQuery(isAsked ? versionOf(first) : null);
  const single = useEnvironmentQuery(versionOf(openRow?.before ?? null));

  const undoComments = useAtomCommand(designEnvironment.undoComments, { reportFailure: false });
  const keepComments = useAtomCommand(designEnvironment.keepComments, { reportFailure: false });

  const run = async (kind: "undo" | "keep", action: () => Promise<ReviewFailure | null>) => {
    if (work !== null) return;
    setWork(kind);
    setFailure(null);
    setLeft(new Set());
    setFailure(await action());
    setWork(null);
  };
  const namesOf = (some: ReadonlyArray<DesignCommentRow>) =>
    some.map(({ messageId, elementId }) => ({ messageId, elementId }));

  const past = isAsked ? whole.data : null;
  const openRowPast = openRow === null ? null : single.data;
  return {
    rows,
    /** Where the images of its drawings are. */
    source: { environmentId, target },
    /** The present drawing, whatever is on the canvas. */
    present,
    isOpen,
    open: (key: string | null) => {
      onOpen();
      setWantsOpen(true);
      setOpenKey(key);
    },
    close: () => {
      setWantsOpen(false);
      setWantsBefore(false);
      setFailure(null);
      setLeft(new Set());
    },
    openKey,
    setOpenKey,
    /** Whether there is a drawing to compare with. */
    canCompare: isOpen && first !== null,
    wantsBefore: isAsked,
    showBefore: (isBefore: boolean) => {
      // What is being typed is sent now: a touch on the switch leaves the focus in the field.
      const typing = document.activeElement;
      if (isBefore && typing instanceof HTMLElement && isEditableFocused(typing)) typing.blur();
      setWantsBefore(isBefore);
    },
    /** What the canvas shows once the drawing before the changes is here. */
    past: past === null ? null : pastDesign(design, past),
    isPastLost: isAsked && whole.error !== null && whole.data === null,
    /** The same, for the row that is open. */
    openRowPast,
    /** The drawings its pictures are taken from, which may not be the one on the canvas. */
    pictured: openRow === null ? [] : [present, openRowPast?.elements ?? NO_ELEMENTS],
    isOpenRowPastLost: openRow !== null && single.error !== null && single.data === null,
    work,
    failure,
    left,
    undo: (some: ReadonlyArray<DesignCommentRow>) =>
      run("undo", async () => {
        const elements = namesOf(some.filter(({ state }) => state === "made"));
        if (elements.length === 0) return null;
        setWantsBefore(false);
        const input = { target, batchId: randomUUID(), elements };
        const done = await untilAnswered(() => undoComments({ environmentId, input }));
        if (typeof done === "string") return done;
        setLeft(new Set(done.value.left.map(reviewKey)));
        return null;
      }),
    keepAll: () =>
      run("keep", async () => {
        const input = { target, elements: namesOf(rows) };
        const done = await untilAnswered(() => keepComments({ environmentId, input }));
        if (typeof done === "string") return done;
        setWantsOpen(false);
        setWantsBefore(false);
        return null;
      }),
  };
}

export type DesignReview = ReturnType<typeof useDesignReview>;
