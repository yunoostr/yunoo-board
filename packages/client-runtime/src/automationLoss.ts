import {
  AutomationLossError,
  type AutomationPublishLoss,
  ScheduledTaskError,
  type ScheduledTaskUpsertInput,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { mFallback, msg, part, plural, type M } from "gt-i18n";

import { type AtomCommandResult, squashAtomCommandFailure } from "./state/runtime.ts";

const isLossError = Schema.is(AutomationLossError);
const isTaskError = Schema.is(ScheduledTaskError);

/**
 * What is agreed to when nobody was asked: nothing. Sent when what publishing gives up could not be
 * read, the server then refuses to give up anything, and says what it would be.
 */
export const NO_LOSS: AutomationPublishLoss = {
  starts: 0,
  deletesAddress: false,
  isMoreUnread: false,
};

/** What would be given up, when that is why nothing was published, or why no task was saved. */
export const lossRefused = (error: unknown): AutomationPublishLoss | null =>
  isLossError(error)
    ? error.loss
    : isTaskError(error) && error.reason === "dropsCalls"
      ? { ...NO_LOSS, starts: error.waitingCalls ?? 0, deletesAddress: true }
      : null;

/** What the person agreed to lose of the calls that wait for a scheduled task; a new one has none. */
export const agreesToDrop = (
  { id }: Pick<ScheduledTaskUpsertInput, "id">,
  agreed: AutomationPublishLoss | undefined,
): Pick<ScheduledTaskUpsertInput, "agreedDroppedCalls"> =>
  id === undefined ? {} : { agreedDroppedCalls: agreed?.starts ?? 0 };

/** What a new version gives up of what waits, for its owner to agree to; null when nothing is. */
export function publishLossText(loss: AutomationPublishLoss, resolve: M = mFallback) {
  const said = [
    ...(loss.deletesAddress
      ? [resolve(msg("Its address will be deleted: calls to it will no longer start this task."))]
      : []),
    ...(loss.starts === 0
      ? []
      : [
          resolve(
            msg`${plural(
              { count: loss.starts },
              {
                one: part`${{ count: loss.starts }} start is waiting: it will be dropped and will never go.`,
                other: part`${{ count: loss.starts }} starts are waiting: they will be dropped and will never go.`,
              },
            )}`,
          ),
        ]),
    ...(loss.isMoreUnread
      ? [resolve(msg("What came in and was not read yet will start nothing."))]
      : []),
  ];
  return said.length === 0 ? null : said.join(" ");
}

/**
 * Sends a change once its owner agreed to what goes with it, asked again as long as the server
 * would give up more than that. Null when they did not agree, or when `send` sent nothing.
 */
export async function onceAgreed<A, E>(props: {
  /** What goes, in sentences; null for nothing, which is not asked. */
  readonly costs: string | null;
  /** Absent for a server that does not ask: it sends no `AutomationLossError` either. */
  readonly agreed: AutomationPublishLoss | undefined;
  readonly ask: (costs: string) => Promise<boolean>;
  readonly send: (
    agreed: AutomationPublishLoss | undefined,
  ) => Promise<AtomCommandResult<A, E> | null>;
  readonly resolve?: M;
}): Promise<AtomCommandResult<A, E> | null> {
  let { agreed, costs } = props;
  for (;;) {
    if (costs !== null && !(await props.ask(costs))) return null;
    const done = await props.send(agreed);
    const more = done?._tag === "Failure" ? lossRefused(squashAtomCommandFailure(done)) : null;
    if (more === null) return done;
    agreed = more;
    costs = publishLossText(more, props.resolve);
  }
}
