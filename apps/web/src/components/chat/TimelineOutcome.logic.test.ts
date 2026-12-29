import {
  BOT_OWNERS_FOLDER_ERROR_CODE,
  BOTS_SIGN_IN_ERROR_CODES,
  ORCHESTRATION_V2_WORKSPACE_PREPARATION_FAILURE_CODE,
  RUN_STOPPED_BY_PROVIDER_REASON,
  RUN_STOPPED_BY_USER_REASON,
  type OrchestrationV2ProviderFailure,
  type OrchestrationV2TurnItem,
} from "@yunoo/contracts";
import {
  CHATGPT_USAGE_LIMIT_CODE,
  CHATGPT_WORKSPACE_USAGE_LIMIT_CODE,
} from "@yunoo/shared/usageLimits";
import { describe, expect, it } from "vite-plus/test";

import { m } from "../../i18n/messages";
import {
  errorCardDetail,
  errorCardText,
  errorHasTimelineCard,
  stopLineText,
} from "./TimelineOutcome.logic";

type ErrorItem = Extract<OrchestrationV2TurnItem, { type: "error" }>;

const error = (title: string | null, failure: Partial<OrchestrationV2ProviderFailure> = {}) =>
  ({
    type: "error",
    title,
    failure: {
      class: "provider_error",
      message: "ECONNREFUSED 127.0.0.1:9",
      code: null,
      retryable: null,
      ...failure,
    },
  }) as unknown as ErrorItem;
const text = (item: ErrorItem, run?: "unsent" | "maybe-sent" | "after-start") =>
  errorCardText(item, run, "Usage limit reached.", m);

describe("errorCardText", () => {
  it("says the agent received nothing only when the run never started", () => {
    expect(text(error("Provider session failed to open"), "unsent")).toEqual({
      title: "The agent could not start.",
      note: "The agent did not receive the message.",
    });
  });

  it("warns that actions may be done once the run had started", () => {
    const { title, note } = text(error("Provider error"), "after-start");
    expect(title).toBe("The work stopped because of an error.");
    expect(note).toContain("Some actions may already be done");
    expect(note).not.toContain("did not receive");
  });

  it("does not speak of work above when the error directly follows the message", () => {
    const alone = (item: ErrorItem) =>
      errorCardText(item, "after-start", "Usage limit reached.", m, true).note;
    expect(alone(error("Provider error"))).toBe(
      "Some actions may already be done: check them before you ask again.",
    );
    expect(alone(error("Usage limit reached", { class: "usage_limit" }))).toBeNull();
  });

  it("doubts, rather than promises, when a restart cut the first send", () => {
    for (const item of [
      error("Provider session failed to open"),
      error("Message is too long", { class: "validation_error" }),
      error("Usage limit reached", { class: "usage_limit" }),
      error("Provider session failed to open", { code: BOTS_SIGN_IN_ERROR_CODES.codex }),
    ]) {
      const { note } = text(item, "maybe-sent");
      expect(note).toContain("may already have received the message");
      expect(note).not.toContain("did not receive");
    }
  });

  it("promises nothing about a run it does not know", () => {
    expect(text(error("Provider error"))).toEqual({
      title: "An error happened during the work.",
      note: null,
    });
  });

  it("says it does not know whether an unconfirmed answer arrived, whatever became of the run", () => {
    for (const run of [undefined, "unsent", "after-start"] as const) {
      const { title, note } = text(error("Answer delivery not confirmed"), run);
      expect(title).toBe("Yunoo could not confirm your answer.");
      expect(note).toContain("may not have reached the agent");
    }
  });

  it.each([
    {
      item: error("Message is too long", { class: "validation_error" }),
      title: "The message is too long.",
      note: "Shorten it",
    },
    {
      item: error("Provider session failed to open", { code: BOT_OWNERS_FOLDER_ERROR_CODE }),
      title: "The agent could not start.",
      note: "start a new thread with this bot",
    },
    {
      item: error("Workspace preparation failed", {
        code: ORCHESTRATION_V2_WORKSPACE_PREPARATION_FAILURE_CODE,
      }),
      title: "The workspace could not be prepared.",
      note: "did not receive",
    },
    {
      item: error("Usage limit reached", { class: "usage_limit" }),
      title: "Usage limit reached.",
      note: "did not receive",
    },
  ])("says what to do about: $title", ({ item, title, note }) => {
    expect(text(item, "unsent").title).toBe(title);
    expect(text(item, "unsent").note).toContain(note);
  });
});

it("says at once how to sign the bots in, and still warns once the run had started", () => {
  const refused = error("Provider error", { code: BOTS_SIGN_IN_ERROR_CODES.codex });
  expect(text(refused, "unsent").note).toContain("yunoo protect login codex");
  const started = text(refused, "after-start").note;
  expect(started).toContain("yunoo protect login codex");
  expect(started).toContain("Some actions may already be done");
});

it("keeps the whole technical message in the detail", () => {
  expect(errorCardDetail(error("Provider error", { code: "E42" }), "Provider error")).toBe(
    "Provider error\nECONNREFUSED 127.0.0.1:9\nE42",
  );
});

it("tells a stop the user asked for from the others", () => {
  const label = (reason: string) => stopLineText(reason, m);
  expect(label(RUN_STOPPED_BY_USER_REASON)).toEqual({
    label: "Work stopped at your request",
    detail: null,
  });
  expect(label(RUN_STOPPED_BY_PROVIDER_REASON).label).toBe("Work stopped by the provider");
  expect(label("Run interrupted before provider start").label).toBe(
    "Work stopped before it started",
  );
  expect(label("The parent task was cancelled")).toEqual({
    label: "Work stopped",
    detail: "The parent task was cancelled",
  });
});

it("leaves the banner to errors without a card, and to ChatGPT's limits", () => {
  const failed = (lastErrorCode: string | null) =>
    errorHasTimelineCard({ status: "failed", lastErrorClass: "provider_error", lastErrorCode });
  expect(failed(null)).toBe(true);
  expect(failed(CHATGPT_USAGE_LIMIT_CODE)).toBe(false);
  expect(failed(CHATGPT_WORKSPACE_USAGE_LIMIT_CODE)).toBe(false);
  // A session error that belongs to no item of the timeline.
  expect(errorHasTimelineCard({ status: "failed", lastErrorClass: null })).toBe(false);
  expect(errorHasTimelineCard({ status: "ready", lastErrorClass: "provider_error" })).toBe(false);
  expect(errorHasTimelineCard(null)).toBe(false);
});
