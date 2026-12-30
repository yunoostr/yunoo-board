import type {
  EnvironmentId,
  ProjectId,
  ServerConfig,
  ThreadId,
  ThreadWorkingCopies,
} from "@yunoo/contracts";
import { resolveWorktreeCleanup } from "@yunoo/shared/projectSettings";
import * as Arr from "effect/Array";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import type { Atom, AtomRegistry } from "effect/reactivity";
import { mFallback, msg, part, plural, type M } from "gt-i18n";

import { type AtomCommand, runAtomCommand } from "./runtime.ts";

type WorkingCopy = ThreadWorkingCopies["copies"][number];

/** "not-allowed": nothing would be lost, but this connection may not delete it. */
export type WorkingCopyStayReason = NonNullable<WorkingCopy["kept"]> | "not-allowed";

/** What deleting threads does to their working copies, before the person agrees to it. */
export interface WorkingCopiesOutcome {
  /** Go with their threads: the machine is set to do it. */
  readonly goes: number;
  /** The machine is set to delete them, and whether it will is not known yet. */
  readonly undecided: number;
  /** Stay, unless the person asks to delete them too. */
  readonly optional: number;
  readonly stays: ReadonlyArray<{ readonly reason: WorkingCopyStayReason; readonly count: number }>;
  /** Whose copies to delete when the person asks for it. */
  readonly offers: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly threadIds: ReadonlyArray<ThreadId>;
  }>;
}

export interface DeletionTarget {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  /** Whether the thread is known to have a working copy. */
  readonly hasWorkingCopy: boolean;
  /** Whether its machine is set to delete copies with their threads. */
  readonly automatic: boolean;
}

/**
 * Asks each machine once, whatever the number of threads. No copy is offered that its machine did
 * not clear. Without an answer, a copy is only said to stay where the machine keeps copies: its
 * cleanup checks again on its own, and may delete what this question could not learn about.
 */
export async function readWorkingCopiesOutcome(
  targets: ReadonlyArray<DeletionTarget>,
  machine: {
    /** Null when the machine could not say. */
    readonly ask: (
      environmentId: EnvironmentId,
      threadIds: ReadonlyArray<ThreadId>,
    ) => Promise<ThreadWorkingCopies | null>;
    readonly canDelete: (environmentId: EnvironmentId) => boolean;
    /** How long to wait for a machine, when the question cannot show before its answer. */
    readonly timeoutMs?: number;
  },
): Promise<WorkingCopiesOutcome> {
  const stays = new Map<WorkingCopyStayReason, number>();
  const stay = (reason: WorkingCopyStayReason) => stays.set(reason, (stays.get(reason) ?? 0) + 1);
  const offers: Array<WorkingCopiesOutcome["offers"][number]> = [];
  let goes = 0;
  let undecided = 0;
  let optional = 0;
  const answers = await Promise.all(
    Object.values(Arr.groupBy(targets, ({ environmentId }) => environmentId)).map(
      async (group) => ({
        environmentId: group[0].environmentId,
        group,
        answer: await Effect.runPromise(
          Effect.promise(() =>
            machine.ask(
              group[0].environmentId,
              group.map(({ threadId }) => threadId),
            ),
          ).pipe(
            Effect.timeoutOrElse({
              duration: machine.timeoutMs ?? Duration.infinity,
              orElse: () => Effect.succeed(null),
            }),
          ),
        ),
      }),
    ),
  );
  for (const { environmentId, group, answer } of answers) {
    if (answer === null) {
      for (const { hasWorkingCopy, automatic } of group) {
        if (!hasWorkingCopy) continue;
        if (automatic) undecided += 1;
        else stay("unchecked");
      }
      continue;
    }
    const offered: Array<ThreadId> = [];
    for (const { kept, automatic, threadIds } of answer.copies) {
      if (kept === "unchecked" && automatic) undecided += 1;
      else if (kept !== null) stay(kept);
      else if (automatic) goes += 1;
      else if (!machine.canDelete(environmentId)) stay("not-allowed");
      else {
        optional += 1;
        offered.push(...threadIds);
      }
    }
    if (offered.length > 0) offers.push({ environmentId, threadIds: offered });
  }
  return {
    goes,
    undecided,
    optional,
    stays: [...stays].map(([reason, count]) => ({ reason, count })),
    offers,
  };
}

const STAY_REASONS = {
  "unsent-work": msg("Work that was never sent"),
  "unsaved-changes": msg("Changes or files that exist only there"),
  "unfinished-operation": msg("A Git operation that was never finished"),
  "in-use": msg("Still used by an agent, a terminal, a task or a project"),
  unchecked: msg("Yunoo could not check that its work was sent"),
  shared: msg("Another thread uses it"),
  unmanaged: msg("Yunoo did not create it"),
  "not-allowed": msg("This connection may not delete it"),
} satisfies Record<WorkingCopyStayReason, string>;

interface Said {
  readonly title: string;
  readonly details: ReadonlyArray<string>;
}

/** The words of the outcome, one part for the copies that go, may go, can be chosen and stay. */
export function workingCopiesWords(
  { goes, undecided, optional, stays }: WorkingCopiesOutcome,
  several: boolean,
  resolve: M = mFallback,
): {
  readonly goes: Said | null;
  readonly undecided: Said | null;
  readonly optional: Said | null;
  readonly stays: Said | null;
} {
  const afterLastCheck = [
    resolve(
      msg(
        "After a last check that all work there was sent. Files Git ignores, such as .env, go too.",
      ),
    ),
  ];
  const staying = stays.reduce((total, { count }) => total + count, 0);
  return {
    goes:
      goes === 0
        ? null
        : {
            title: several
              ? resolve(
                  msg`${plural(
                    { count: goes },
                    {
                      one: part`${{ count: goes }} working copy is deleted too`,
                      other: part`${{ count: goes }} working copies are deleted too`,
                    },
                  )}`,
                )
              : resolve(msg("The working copy is deleted too")),
            details: afterLastCheck,
          },
    undecided:
      undecided === 0
        ? null
        : {
            title: several
              ? resolve(
                  msg`${plural(
                    { count: undecided },
                    {
                      one: part`${{ count: undecided }} working copy may be deleted too`,
                      other: part`${{ count: undecided }} working copies may be deleted too`,
                    },
                  )}`,
                )
              : resolve(msg("The working copy may be deleted too")),
            details: afterLastCheck,
          },
    optional:
      optional === 0
        ? null
        : {
            title: several
              ? resolve(
                  msg`${plural(
                    { count: optional },
                    {
                      one: part`Also delete ${{ count: optional }} working copy`,
                      other: part`Also delete ${{ count: optional }} working copies`,
                    },
                  )}`,
                )
              : resolve(msg("Also delete the working copy")),
            details: [
              resolve(msg("All work there was sent. Files Git ignores, such as .env, go too.")),
            ],
          },
    stays:
      staying === 0
        ? null
        : {
            title: several
              ? resolve(
                  msg`${plural(
                    { count: staying },
                    {
                      one: part`${{ count: staying }} working copy stays for now`,
                      other: part`${{ count: staying }} working copies stay for now`,
                    },
                  )}`,
                )
              : resolve(msg("The working copy stays for now")),
            details: stays.map(({ reason, count }) =>
              several
                ? resolve(msg`${{ reason: resolve(STAY_REASONS[reason]) }}: ${{ count }}`)
                : resolve(STAY_REASONS[reason]),
            ),
          },
  };
}

/** The outcome for a native alert, which has buttons and no checkbox. */
export function workingCopiesAlert(
  outcome: WorkingCopiesOutcome,
  several: boolean,
  resolve: M = mFallback,
): { readonly message: string; readonly deleteTooText: string | null } {
  const { goes, undecided, optional, stays } = workingCopiesWords(outcome, several, resolve);
  const count = outcome.optional;
  const offer = optional && {
    title: several
      ? resolve(
          msg`${plural(
            { count },
            {
              one: part`${{ count }} working copy stays, unless you delete it too`,
              other: part`${{ count }} working copies stay, unless you delete them too`,
            },
          )}`,
        )
      : resolve(msg("The working copy stays, unless you delete it too")),
    details: optional.details,
  };
  return {
    message: [goes, undecided, offer, stays]
      .flatMap((said) => (said === null ? [] : [[said.title, ...said.details].join("\n")]))
      .join("\n\n"),
    deleteTooText:
      optional === null
        ? null
        : several
          ? resolve(msg("Delete with working copies"))
          : resolve(msg("Delete with working copy")),
  };
}

/** A phone's alert cannot fill in later, so it waits this long for the machines. */
const ALERT_WAIT_MS = 3_000;

type WorkingCopiesCommand<A, E> = AtomCommand<
  {
    readonly environmentId: EnvironmentId;
    readonly input: { readonly threadIds: ReadonlyArray<ThreadId> };
  },
  A,
  E
>;

/** What the phone apps need around the alert that deletes threads. */
export function createThreadDeletionCopies<ReadError, DeleteError>(app: {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly serverConfigsAtom: Atom.Atom<ReadonlyMap<EnvironmentId, ServerConfig>>;
  readonly threadWorkingCopies: WorkingCopiesCommand<ThreadWorkingCopies, ReadError>;
  readonly deleteWorkingCopies: WorkingCopiesCommand<void, DeleteError>;
  readonly canDelete: (environmentId: EnvironmentId) => boolean;
}) {
  return {
    /** Null, at once, when no machine of these threads can say what becomes of a copy. */
    read: (
      threads: ReadonlyArray<{
        readonly environmentId: EnvironmentId;
        readonly id: ThreadId;
        readonly projectId: ProjectId;
        readonly worktreePath: string | null;
      }>,
    ): Promise<WorkingCopiesOutcome> | null => {
      const configs = app.registry.get(app.serverConfigsAtom);
      const targets = threads.flatMap(({ environmentId, id, projectId, worktreePath }) => {
        const config = configs.get(environmentId);
        return config?.environment.capabilities.threadWorkingCopies === true
          ? [
              {
                environmentId,
                threadId: id,
                hasWorkingCopy: worktreePath !== null,
                automatic: resolveWorktreeCleanup(config.settings, projectId).worktreeOnDelete,
              },
            ]
          : [];
      });
      if (targets.length === 0) return null;
      return readWorkingCopiesOutcome(targets, {
        ask: async (environmentId, threadIds) => {
          const answer = await runAtomCommand(
            app.registry,
            app.threadWorkingCopies,
            { environmentId, input: { threadIds } },
            { reportFailure: false },
          );
          return answer._tag === "Success" ? answer.value : null;
        },
        canDelete: app.canDelete,
        timeoutMs: ALERT_WAIT_MS,
      });
    },
    /** Once their threads are deleted. False when a machine did not take the request. */
    remove: async (offers: WorkingCopiesOutcome["offers"]): Promise<boolean> => {
      const results = await Promise.all(
        offers.map((offer) =>
          runAtomCommand(
            app.registry,
            app.deleteWorkingCopies,
            { environmentId: offer.environmentId, input: { threadIds: offer.threadIds } },
            { reportFailure: false },
          ),
        ),
      );
      return results.every(({ _tag }) => _tag === "Success");
    },
  };
}
