import {
  BOT_CANNOT_START_ERROR_CODE,
  BOT_OWNERS_FOLDER_ERROR_CODE,
  BOTS_SIGN_IN_ERROR_CODES,
  ORCHESTRATION_V2_WORKSPACE_PREPARATION_FAILURE_CODE,
  RUN_STOPPED_BY_PROVIDER_REASON,
  RUN_STOPPED_BY_USER_REASON,
  type OrchestrationV2ProviderFailure,
  type OrchestrationV2Run,
  type OrchestrationV2RunAttempt,
  type OrchestrationV2TurnItem,
} from "@yunoo/contracts";
import { agentMayHaveMessage } from "@yunoo/shared/orchestrationV2ManualContinuation";
import {
  CHATGPT_USAGE_LIMIT_CODE,
  CHATGPT_WORKSPACE_USAGE_LIMIT_CODE,
} from "@yunoo/shared/usageLimits";
import { msg, type M } from "gt-i18n";

import { providerFailureMessage } from "../errors/providerFailure.ts";

/**
 * How a failed run ended: before the agent could get the message, once it had started, or without
 * starting again after a restart cut the first send.
 */
export type RunFailure = "unsent" | "maybe-sent" | "after-start";

export type RunFailureSource = Pick<OrchestrationV2Run, "id"> &
  Partial<Pick<OrchestrationV2Run, "status" | "startedAt" | "manualContinuationOfRunId">>;

export type RunAttemptSource = Pick<
  OrchestrationV2RunAttempt,
  "runId" | "sendStartedAt" | "startedModes"
>;

export function runFailure(
  run: RunFailureSource,
  runs: ReadonlyArray<RunFailureSource>,
  attempts: ReadonlyArray<RunAttemptSource> | undefined,
): RunFailure | undefined {
  const { startedAt } = run;
  if (run.status !== "failed" || startedAt === undefined) return undefined;
  if (startedAt !== null) return "after-start";
  // Without the attempts, nothing tells whether a restart cut a send.
  return attempts === undefined || agentMayHaveMessage({ ...run, startedAt }, { runs, attempts })
    ? "maybe-sent"
    : "unsent";
}

type ErrorItem = Extract<OrchestrationV2TurnItem, { type: "error" }>;

/** The titles the server gives the errors that call for words of their own. */
const ANSWER_UNCONFIRMED_TITLE = "Answer delivery not confirmed";
const MESSAGE_TOO_LONG_TITLE = "Message is too long";
const STOPPED_BEFORE_START = "Run interrupted before provider start";

/** Refusals of a protected bot. Their message says what to do, so the card shows it at once. */
const BOT_REFUSAL_CODES: ReadonlySet<string> = new Set([
  BOT_CANNOT_START_ERROR_CODE,
  BOT_OWNERS_FOLDER_ERROR_CODE,
  ...Object.values(BOTS_SIGN_IN_ERROR_CODES),
]);

export interface ErrorCardText {
  /** What failed. */
  readonly title: string;
  /** What is not lost, or what to check. Null when Yunoo knows neither. */
  readonly note: string | null;
}

/**
 * What an error card says. It only promises what Yunoo knows: that the agent received nothing when
 * the run ended before any send, and otherwise that some actions may be done already.
 */
export function errorCardText(
  item: ErrorItem,
  failed: RunFailure | undefined,
  usageLimitLabel: string,
  resolve: M,
  nothingAbove = false,
): ErrorCardText {
  const { failure } = item;
  if (failure.code === ORCHESTRATION_V2_WORKSPACE_PREPARATION_FAILURE_CODE) {
    return {
      title: resolve(msg("The workspace could not be prepared.")),
      note: resolve(msg("The agent did not receive the message.")),
    };
  }
  if (item.title === ANSWER_UNCONFIRMED_TITLE) {
    return {
      title: resolve(msg("Yunoo could not confirm your answer.")),
      note: resolve(
        msg(
          "It may not have reached the agent. If the work stays stuck, stop it and give your answer in a message.",
        ),
      ),
    };
  }
  const maybeSent = resolve(
    msg(
      "The agent may already have received the message. Check what is done before you ask again.",
    ),
  );
  if (failure.class === "usage_limit") {
    return {
      title: usageLimitLabel,
      note:
        failed === "unsent"
          ? resolve(msg("The agent did not receive the message."))
          : failed === "after-start" && !nothingAbove
            ? resolve(msg("What is above is kept."))
            : failed === "maybe-sent"
              ? maybeSent
              : null,
    };
  }
  const refusal =
    failure.code !== null && BOT_REFUSAL_CODES.has(failure.code)
      ? providerFailureMessage(failure, resolve)
      : null;
  if (failed === "unsent") {
    if (refusal !== null) {
      return { title: resolve(msg("The agent could not start.")), note: refusal };
    }
    return item.title === MESSAGE_TOO_LONG_TITLE
      ? {
          title: resolve(msg("The message is too long.")),
          note: resolve(msg("The agent did not receive it. Shorten it and send it again.")),
        }
      : {
          title: resolve(msg("The agent could not start.")),
          note: resolve(msg("The agent did not receive the message.")),
        };
  }
  if (failed === "maybe-sent") {
    return {
      title:
        item.title === MESSAGE_TOO_LONG_TITLE
          ? resolve(msg("The message is too long."))
          : resolve(msg("The agent could not start.")),
      note: refusal === null ? maybeSent : `${refusal} ${maybeSent}`,
    };
  }
  if (failed === "after-start") {
    const caution = resolve(
      nothingAbove
        ? msg("Some actions may already be done: check them before you ask again.")
        : msg(
            "What is above is kept. Some actions may already be done: check them before you ask again.",
          ),
    );
    return {
      title: resolve(msg("The work stopped because of an error.")),
      note: refusal === null ? caution : `${refusal} ${caution}`,
    };
  }
  return { title: resolve(msg("An error happened during the work.")), note: refusal };
}

/** Everything the server said about an error, for whoever has to fix it. */
export function errorCardDetail(item: ErrorItem, label: string): string {
  return [label, item.failure.message, item.failure.code].filter(Boolean).join("\n");
}

/** Why a run stopped. A stop someone asked for never reads like an error. */
export function stopLineText(
  reason: string,
  resolve: M,
): { readonly label: string; readonly detail: string | null } {
  switch (reason.trim()) {
    case RUN_STOPPED_BY_USER_REASON:
      return { label: resolve(msg("Work stopped at your request")), detail: null };
    case RUN_STOPPED_BY_PROVIDER_REASON:
      return { label: resolve(msg("Work stopped by the provider")), detail: null };
    case STOPPED_BEFORE_START:
      return { label: resolve(msg("Work stopped before it started")), detail: null };
    // An agent stopped it, and says why in its own words.
    default:
      return { label: resolve(msg("Work stopped")), detail: reason.trim() || null };
  }
}

/**
 * Whether the timeline shows a thread's error on its own card, so the banner above does not repeat
 * its technical message. ChatGPT's limits keep their banner, which holds what to do about them.
 */
export function errorHasTimelineCard(
  runtime: {
    readonly status: string;
    readonly lastErrorClass?: OrchestrationV2ProviderFailure["class"] | null | undefined;
    readonly lastErrorCode?: string | null | undefined;
  } | null,
): boolean {
  return (
    runtime?.status === "failed" &&
    runtime.lastErrorClass != null &&
    runtime.lastErrorCode !== CHATGPT_USAGE_LIMIT_CODE &&
    runtime.lastErrorCode !== CHATGPT_WORKSPACE_USAGE_LIMIT_CODE
  );
}
