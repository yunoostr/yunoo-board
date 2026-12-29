import {
  type EnvironmentId,
  type ProjectId,
  SETTLED_THREAD_DELETE_DAY_CHOICES,
  type SettledThreadCount,
} from "@yunoo/contracts";
import { AsyncResult } from "effect/reactivity";
import { mFallback, msg, part, plural, type M } from "gt-i18n";

/** One place a delay is about to apply: a machine, or one of its projects. */
export interface SettledThreadDeletionTarget {
  readonly environmentId: EnvironmentId;
  /** Null: every project of the machine without a delay of its own. */
  readonly projectId: ProjectId | null;
  /** Null never deletes. */
  readonly afterDays: number | null;
}

export interface SettledThreadDeletionQuestion {
  readonly title: string;
  readonly message: string;
  readonly confirmLabel: string;
}

/** Never, the delays offered, and one saved outside that list so that it stays visible. */
export function settledThreadDelayChoices(saved: number | null): readonly (number | null)[] {
  const days = new Set<number>(SETTLED_THREAD_DELETE_DAY_CHOICES);
  if (saved !== null) days.add(saved);
  return [null, ...[...days].sort((a, b) => a - b)];
}

export function settledThreadDelayLabel(days: number | null, resolve: M = mFallback): string {
  if (days === null) return resolve(msg("Never"));
  return resolve(
    msg`${plural(
      { count: days },
      { one: part`${{ count: days }} day`, other: part`${{ count: days }} days` },
    )}`,
  );
}

function deletionQuestion(
  days: number | null,
  threads: number,
  resolve: M,
): SettledThreadDeletionQuestion {
  const title =
    days === null
      ? msg("Delete settled threads automatically?")
      : msg`${plural(
          { count: days },
          {
            one: part`Delete settled threads after ${{ count: days }} day?`,
            other: part`Delete settled threads after ${{ count: days }} days?`,
          },
        )}`;
  const now =
    threads === 0
      ? msg("No thread will be deleted right away.")
      : msg`${plural(
          { count: threads },
          {
            one: part`${{ count: threads }} thread will be deleted right away.`,
            other: part`${{ count: threads }} threads will be deleted right away.`,
          },
        )}`;
  const later = msg(
    "After that, each thread is deleted once it has been settled for that long. Deleted threads can't be recovered.",
  );
  return {
    title: resolve(title),
    message: `${resolve(now)}\n${resolve(later)}`,
    confirmLabel: resolve(msg("Delete automatically")),
  };
}

/**
 * Resolves true once the person accepts what these delays delete at once, or when none deletes
 * anything. When one machine cannot count its threads nobody is asked: a partial count would
 * announce fewer deletions than the change makes.
 */
export async function confirmSettledThreadDeletion<E>(input: {
  readonly targets: readonly SettledThreadDeletionTarget[];
  readonly count: (request: {
    readonly environmentId: EnvironmentId;
    readonly input: { readonly projectId: ProjectId | null; readonly afterDays: number };
  }) => Promise<AsyncResult.AsyncResult<SettledThreadCount, E>>;
  readonly confirm: (question: SettledThreadDeletionQuestion) => Promise<boolean>;
  readonly onUncounted: (message: string) => void;
  readonly resolve?: M;
}): Promise<boolean> {
  const resolve = input.resolve ?? mFallback;
  const requests = input.targets.flatMap(({ environmentId, projectId, afterDays }) =>
    afterDays === null ? [] : [{ environmentId, input: { projectId, afterDays } }],
  );
  const [first] = requests;
  if (first === undefined) return true;
  const results = await Promise.all(requests.map((request) => input.count(request))).catch(
    () => null,
  );
  let threads = 0;
  for (const result of results ?? [null]) {
    if (result === null || !AsyncResult.isSuccess(result)) {
      input.onUncounted(resolve(msg("Could not count the threads this would delete. Try again.")));
      return false;
    }
    threads += result.value.count;
  }
  const days = first.input.afterDays;
  const sameDelay = requests.every((request) => request.input.afterDays === days);
  return input.confirm(deletionQuestion(sameDelay ? days : null, threads, resolve));
}
