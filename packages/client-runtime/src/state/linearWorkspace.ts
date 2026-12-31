import {
  LINEAR_LOOKUP_LIMIT,
  type LinearIssue,
  type LinearReference,
  type LinearReferenceSummary,
  type LinearSyncStatus,
  type LinearWorkspace,
  type LinearWorkspaceEvent,
  WS_METHODS,
} from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Request from "effect/Request";
import * as RequestResolver from "effect/RequestResolver";
import * as Stream from "effect/Stream";
import { Atom, AsyncResult } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import * as EnvironmentSupervisor from "../connection/supervisor.ts";
import {
  type EnvironmentRpcFailure,
  type EnvironmentRpcUnavailableError,
  request,
} from "../rpc/client.ts";
import {
  createEnvironmentQueryAtomFamily,
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

/** The client's copy of one Linear workspace, built from `linear.subscribeWorkspace`. */
export interface LinearWorkspaceCopy {
  readonly workspace: LinearWorkspace;
  readonly issues: ReadonlyArray<LinearIssue>;
  readonly status: LinearSyncStatus | null;
}

/** Applies one event; changes before the first snapshot have nothing to apply to. */
export function applyLinearWorkspaceEvent(
  copy: LinearWorkspaceCopy | null,
  event: LinearWorkspaceEvent,
): LinearWorkspaceCopy | null {
  if (event.type === "snapshot") {
    return { workspace: event.workspace, issues: event.issues, status: copy?.status ?? null };
  }
  if (copy === null) return null;
  switch (event.type) {
    case "workspace":
      return { ...copy, workspace: event.workspace };
    case "status":
      return { ...copy, status: event.status };
    case "upserted": {
      const changed = new Map(event.issues.map((issue) => [issue.id, issue]));
      return {
        ...copy,
        issues: [...copy.issues.filter((issue) => !changed.has(issue.id)), ...changed.values()],
      };
    }
    case "removed": {
      const removed = new Set(event.issueIds);
      return { ...copy, issues: copy.issues.filter((issue) => !removed.has(issue.id)) };
    }
  }
}

interface ViewIssuesSignal {
  readonly issues: ReadonlyArray<LinearIssue> | null;
  readonly viewUpdatedAt: string | null;
}

/**
 * Changes with the copy's issues, whose array only a snapshot, upserted or removed issues
 * replace, and with the view's own edits; not with sync status or other workspace records.
 */
export const viewIssuesSignal = (
  copy: Atom.Atom<AsyncResult.AsyncResult<LinearWorkspaceCopy, unknown>>,
  viewId: string,
): Atom.Atom<ViewIssuesSignal> =>
  Atom.make((get): ViewIssuesSignal => {
    const result = get(copy);
    if (result._tag !== "Success") return { issues: null, viewUpdatedAt: null };
    return {
      issues: result.value.issues,
      viewUpdatedAt:
        result.value.workspace.views.find((view) => view.id === viewId)?.updatedAt ?? null,
    };
  }).pipe(
    Atom.withEquality<ViewIssuesSignal>(
      (left, right) => left.issues === right.issues && left.viewUpdatedAt === right.viewUpdatedAt,
    ),
  );

/** What the server's copies say of one link; `summary` is null when none holds it. */
export interface LinearReferenceAnswer {
  /** Whether the server holds a key for any Linear account. */
  readonly connected: boolean;
  readonly summary: LinearReferenceSummary | null;
}

class LinearReferenceRequest extends Request.Class<
  {
    readonly reference: LinearReference;
    readonly supervisor: EnvironmentSupervisor.EnvironmentSupervisor["Service"];
  },
  LinearReferenceAnswer,
  EnvironmentRpcFailure<typeof WS_METHODS.linearLookup> | EnvironmentRpcUnavailableError
> {}

const referenceKey = ({ workspace, type, key }: LinearReference) =>
  JSON.stringify([workspace, type, key]);

/** Every link that asks in the same tick shares one call, and each distinct one is named once. */
const linearReferenceResolver = RequestResolver.makeWith<LinearReferenceRequest>({
  batchKey: (entry) => entry.request.supervisor,
  delay: Effect.yieldNow,
  collectWhile: (entries) => entries.size < LINEAR_LOOKUP_LIMIT,
  runAll: Effect.fnUntraced(function* (entries) {
    const references = new Map(
      entries.map((entry) => [referenceKey(entry.request.reference), entry.request.reference]),
    );
    const [first, ...rest] = [...references.values()];
    if (first === undefined) return;
    const result = yield* request(WS_METHODS.linearLookup, { references: [first, ...rest] }).pipe(
      Effect.provideService(
        EnvironmentSupervisor.EnvironmentSupervisor,
        entries[0].request.supervisor,
      ),
    );
    const places = new Map([...references.keys()].map((key, index) => [key, index]));
    for (const entry of entries) {
      const place = places.get(referenceKey(entry.request.reference));
      entry.completeUnsafe(
        Exit.succeed({
          connected: result.connected,
          summary: (place === undefined ? null : result.entries[place]) ?? null,
        }),
      );
    }
  }),
});

export function createLinearWorkspaceEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  /** One account's workspace and issues, kept current while subscribed. */
  const copy = createEnvironmentRpcSubscriptionAtomFamily(runtime, {
    label: "environment-data:linear:workspace",
    tag: WS_METHODS.linearSubscribeWorkspace,
    transform: (events) =>
      events.pipe(
        Stream.scan((): LinearWorkspaceCopy | null => null, applyLinearWorkspaceEvent),
        // The seed, and anything before the snapshot, is not a copy.
        Stream.filter((copy): copy is LinearWorkspaceCopy => copy !== null),
      ),
  });
  return {
    /** The connected Linear accounts and the workspace each reaches. */
    workspaces: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:linear:workspaces",
      tag: WS_METHODS.linearListWorkspaces,
    }),
    copy,
    /**
     * The name and state of what one Linear link points at, from the server's stored copies.
     * Kept half an hour, so a message scrolled back into view shows its names at once.
     */
    reference: createEnvironmentQueryAtomFamily(runtime, {
      label: "environment-data:linear:reference",
      staleTimeMs: 5 * 60_000,
      idleTtlMs: 30 * 60_000,
      execute: Effect.fnUntraced(function* (reference: LinearReference) {
        const supervisor = yield* EnvironmentSupervisor.EnvironmentSupervisor;
        return yield* Effect.request(
          new LinearReferenceRequest({ reference, supervisor }),
          linearReferenceResolver,
        );
      }),
    }),
    /**
     * The issues that answer a "#" query, from the server's stored copies. While a first copy is
     * read from Linear, what the others answer shows at once and the query waits for the rest.
     */
    issueSearch: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:linear:issue-search",
      tag: WS_METHODS.linearSearchIssues,
      execute: Effect.fnUntraced(function* (input, emit) {
        const found = yield* request(WS_METHODS.linearSearchIssues, input);
        if (!found.isReading) return found;
        yield* emit(found);
        return yield* request(WS_METHODS.linearSearchIssues, { ...input, waitForCopies: true });
      }),
    }),
    /**
     * The issues Linear lists in a view the client cannot filter itself, asked again when the
     * copy's issues change (a snapshot, upserted or removed issues) or the view itself does; the
     * server answers from a 30-second memo.
     */
    /** One change to one issue or several; the copy shows it through its own events. */
    updateIssues: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:linear:update-issues",
      tag: WS_METHODS.linearUpdateIssues,
    }),
    viewIssues: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:linear:view-issues",
      tag: WS_METHODS.linearViewIssues,
      refreshTrigger: ({ environmentId, input }) =>
        viewIssuesSignal(
          copy({
            environmentId,
            input: input.accountId === undefined ? {} : { accountId: input.accountId },
          }),
          input.viewId,
        ),
    }),
  };
}
