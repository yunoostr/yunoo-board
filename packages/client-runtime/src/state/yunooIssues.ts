import { type YunooIssue, type YunooIssueEvent, WS_METHODS } from "@yunoo/contracts";
import * as Stream from "effect/Stream";
import { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

const newestFirst = (left: YunooIssue, right: YunooIssue) =>
  right.createdAt.localeCompare(left.createdAt) || left.id.localeCompare(right.id);

/** Issues stay newest first, whichever event arrives. */
export function applyYunooIssueEvent(
  issues: ReadonlyArray<YunooIssue>,
  event: YunooIssueEvent,
): ReadonlyArray<YunooIssue> {
  switch (event.type) {
    case "snapshot":
      return [...event.issues].sort(newestFirst);
    case "upserted":
      return [...issues.filter((issue) => issue.id !== event.issue.id), event.issue].sort(
        newestFirst,
      );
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
          Stream.scan((): ReadonlyArray<YunooIssue> => [], applyYunooIssueEvent),
          // The server sends every issue first; the empty seed is not a state of its own.
          Stream.drop(1),
        ),
    }),
    create: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:yunoo-issues:create",
      tag: WS_METHODS.yunooIssuesCreate,
    }),
  };
}
