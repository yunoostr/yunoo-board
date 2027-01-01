import type { PullRequestCheck, PullRequestChecksState, PullRequestState } from "@yunoo/contracts";

import { m, type MessageResolver } from "~/i18n/messages";

import {
  PULL_REQUEST_STATE_PRESENTATION,
  type PullRequestStatePresentation,
} from "./pullRequestIcons";

export function resolvePullRequestState(
  input: {
    readonly state: PullRequestState;
    readonly isDraft: boolean;
  },
  resolve: MessageResolver = m,
): PullRequestStatePresentation {
  const key = input.state === "open" && input.isDraft ? "draft" : input.state;
  const presentation = PULL_REQUEST_STATE_PRESENTATION[key];
  return { ...presentation, label: resolve(presentation.label) };
}

export function pullRequestChecksState(
  checks: ReadonlyArray<PullRequestCheck>,
): PullRequestChecksState | null {
  if (checks.length === 0) return null;
  const statuses = new Set(checks.map((check) => check.status));
  if (statuses.has("failure") || statuses.has("cancelled")) return "failing";
  if (statuses.has("pending") || statuses.has("action-required")) return "pending";
  return statuses.has("success") ? "passing" : null;
}
