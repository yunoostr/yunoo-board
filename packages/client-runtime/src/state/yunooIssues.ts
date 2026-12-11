import {
  type YunooIssue,
  type YunooIssueEvent,
  type YunooIssueView,
  WS_METHODS,
} from "@yunoo/contracts";
import * as Stream from "effect/Stream";
import { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

const newestFirst = (left: YunooIssue, right: YunooIssue) =>
  right.createdAt.localeCompare(left.createdAt) || left.id.localeCompare(right.id);

export interface YunooIssuesState {
  readonly issues: ReadonlyArray<YunooIssue>;
  readonly views: ReadonlyArray<YunooIssueView>;
}

export const EMPTY_YUNOO_ISSUES_STATE: YunooIssuesState = { issues: [], views: [] };

/** Issues stay newest first, whichever event arrives. */
export function applyYunooIssueEvent(
  state: YunooIssuesState,
  event: YunooIssueEvent,
): YunooIssuesState {
  switch (event.type) {
    case "snapshot":
      return { ...state, issues: [...event.issues].sort(newestFirst) };
    case "upserted":
      return {
        ...state,
        issues: [...state.issues.filter((issue) => issue.id !== event.issue.id), event.issue].sort(
          newestFirst,
        ),
      };
    case "views":
      return { ...state, views: event.views };
  }
}

export function createYunooIssueEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    /** Every issue of the environment, kept current by `yunooIssues.subscribe`. */
    list: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:yunoo-issues:list",
      tag: WS_METHODS.yunooIssuesSubscribe,
      transform: (events) =>
        events.pipe(
          Stream.scan(() => EMPTY_YUNOO_ISSUES_STATE, applyYunooIssueEvent),
          // The server sends every issue first; the empty seed is not a state of its own.
          Stream.drop(1),
        ),
    }),
    create: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:yunoo-issues:create",
      tag: WS_METHODS.yunooIssuesCreate,
    }),
    update: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:yunoo-issues:update",
      tag: WS_METHODS.yunooIssuesUpdate,
    }),
    saveView: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:yunoo-issues:save-view",
      tag: WS_METHODS.yunooIssuesSaveView,
    }),
    deleteView: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:yunoo-issues:delete-view",
      tag: WS_METHODS.yunooIssuesDeleteView,
    }),
  };
}
