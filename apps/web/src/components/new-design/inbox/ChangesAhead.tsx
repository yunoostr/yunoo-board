import type { AutomationInboxApproval, AutomationMergePin, EnvironmentId } from "@yunoo/contracts";
import { useGT } from "gt-react";

import {
  answersTold,
  changesNothing,
  type Told,
  useChangeSteps,
  useTargetText,
  WhatFollows,
} from "../../inbox/AnswersAhead";
import { type StoodTarget, stoodTargets } from "../../inbox/answersAhead.logic";
import { useWithheldText } from "../../automations/withheldText";
import { RequestCard } from "../requests/RequestCard";

type Approval = typeof AutomationInboxApproval.Type;

/** What happens to one issue or pull request, a change a line. */
function Target({
  target,
  numbered,
}: {
  readonly target: StoodTarget;
  readonly numbered: boolean;
}) {
  const gt = useGT();
  const withheld = useWithheldText();
  const { title, notes } = useTargetText(target);
  const steps = useChangeSteps()(target.changes);
  const name = target.title === undefined ? undefined : target.name;
  return (
    <li className="flex flex-col gap-1 px-3.5 py-2.5">
      <p className="wrap-anywhere">
        {name === undefined ? null : <b className="me-1.5 font-semibold">{name}</b>}
        {target.url === undefined ? (
          <span className={name === undefined ? "font-medium" : "text-nd-text-muted"}>
            {withheld(title)}
          </span>
        ) : (
          <a
            href={target.url}
            target="_blank"
            rel="noreferrer"
            className="text-nd-text-muted underline-offset-2 hover:text-nd-text hover:underline"
          >
            {withheld(title)}
          </a>
        )}
      </p>
      <ol className="flex flex-col gap-1">
        {steps.map(({ text, isAlready }, index) => (
          // oxlint-disable-next-line react/no-array-index-key -- told once, never reordered; two changes may read alike
          <li key={index} className="flex items-start gap-2.5">
            {numbered && steps.length > 1 ? (
              <span
                aria-hidden
                className="mt-px flex size-4.5 shrink-0 items-center justify-center rounded-md border border-nd-line-selected text-2xs leading-none text-nd-text-muted tabular-nums"
              >
                {index + 1}
              </span>
            ) : null}
            <span className="min-w-0 wrap-anywhere">
              {withheld(text)}
              {isAlready ? (
                <span className="text-nd-text-muted"> {gt`(already so when you were asked)`}</span>
              ) : null}
            </span>
          </li>
        ))}
      </ol>
      {notes.map((note) => (
        <p key={note} className="text-xs text-nd-text-muted wrap-anywhere">
          {withheld(note)}
        </p>
      ))}
    </li>
  );
}

function AnswerAhead(props: {
  readonly environmentId: EnvironmentId;
  readonly choice: string;
  readonly told: Told;
  readonly merges: ReadonlyArray<AutomationMergePin>;
}) {
  const gt = useGT();
  const { choice, merges, told } = props;
  const targets = stoodTargets(told, null);
  return (
    <section aria-label={gt`If you choose “${{ choice }}”`} className="divide-y divide-nd-line">
      <p className="px-3.5 py-2 text-xs text-nd-text-faint wrap-anywhere">
        {gt`If you choose “${{ choice }}”`}
      </p>
      {targets.length === 0 ? null : (
        <ul className="divide-y divide-nd-line">
          {targets.map((target, index) => (
            // Told in the order of the steps inside one item, never between several.
            // oxlint-disable-next-line react/no-array-index-key -- told once, never reordered; two new issues share every field
            <Target key={index} target={target} numbered={targets.length === 1} />
          ))}
        </ul>
      )}
      <div className="flex flex-col gap-1 px-3.5 py-2.5 text-nd-text-muted wrap-anywhere empty:hidden">
        {changesNothing(told, merges) ? (
          <p>{gt`Nothing changes: the automation ends there.`}</p>
        ) : null}
        {told.stops ? (
          <p>{gt`As things are, the automation stops there: a step cannot be done.`}</p>
        ) : null}
        <WhatFollows environmentId={props.environmentId} told={told} merges={merges} />
      </div>
    </section>
  );
}

/** What each answer to an automation leads to, all of it, before the owner gives one. */
export function ChangesAhead(props: {
  readonly environmentId: EnvironmentId;
  readonly item: Approval;
  readonly approve: string;
  readonly refuse: string;
}) {
  const { yes, no, merges } = answersTold(props.item);
  return (
    <RequestCard className="mt-4">
      <AnswerAhead
        environmentId={props.environmentId}
        choice={props.approve}
        told={yes}
        merges={merges}
      />
      <AnswerAhead
        environmentId={props.environmentId}
        choice={props.refuse}
        told={no}
        merges={[]}
      />
    </RequestCard>
  );
}
