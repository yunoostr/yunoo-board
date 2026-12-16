import { assert, describe, it } from "@effect/vitest";
import * as EffectAcpErrors from "@yunoo/effect-acp/errors";
import * as DateTime from "effect/DateTime";

import { ompAcpArgs, ompApprovalMode, ompPromptFailure } from "./adapter.ts";

const now = DateTime.makeUnsafe("2026-12-16T12:00:00.000Z");
// omp 19.7.0 `#resolvePromptOutcome`: "Provider request failed: <message>", HTTP status in data.
const providerError = (message: string, httpStatus?: number) =>
  new EffectAcpErrors.AcpRequestError({
    code: -32603,
    errorMessage: `Provider request failed: ${message}`,
    data: { provider: "openai-codex", model: "gpt-5.5", httpStatus },
  });

describe("ompApprovalMode", () => {
  it("runs Full access as yolo and every other mode as always-ask", () => {
    assert.equal(ompApprovalMode({ runtimeMode: "full-access" }), "yolo");
    assert.equal(ompApprovalMode({ runtimeMode: "approval-required" }), "always-ask");
    // Not offered for omp: a stored Auto or Auto-accept edits thread runs Supervised.
    assert.equal(ompApprovalMode({ runtimeMode: "auto-accept-edits" }), "always-ask");
    assert.equal(ompApprovalMode({ runtimeMode: "auto" }), "always-ask");
  });

  it("keeps omp asking when an approval or sandbox override is set", () => {
    assert.equal(
      ompApprovalMode({ runtimeMode: "full-access", approvalPolicy: "on-request" }),
      "always-ask",
    );
    assert.equal(
      ompApprovalMode({ runtimeMode: "full-access", sandboxPolicy: { type: "readOnly" } }),
      "always-ask",
    );
  });
});

describe("ompAcpArgs", () => {
  it("passes the launch arguments after omp acp and its approval mode", () => {
    assert.deepEqual(ompAcpArgs("", "always-ask"), ["acp", "--approval-mode", "always-ask"]);
    assert.deepEqual(ompAcpArgs('--no-extensions --model "openai/gpt-5.5"', "yolo"), [
      "acp",
      "--approval-mode",
      "yolo",
      "--no-extensions",
      "--model",
      "openai/gpt-5.5",
    ]);
  });
});

describe("ompPromptFailure", () => {
  it("classifies a 429 as a usage limit, resetting when omp says to try again", () => {
    const failure = ompPromptFailure(
      providerError("You have hit your ChatGPT usage limit. Try again in ~158 min.", 429),
      now,
    );
    assert.equal(failure.class, "usage_limit");
    assert.equal(failure.resetAt, "2026-12-16T14:38:00.000Z");
    assert.equal(failure.code, "-32603");
  });

  it("classifies quota wording without a status, and leaves the reset unknown", () => {
    const failure = ompPromptFailure(providerError("Rate limit exceeded for model"), now);
    assert.equal(failure.class, "usage_limit");
    assert.isUndefined(failure.resetAt);
  });

  it("keeps other errors as provider errors with omp's message", () => {
    const failure = ompPromptFailure(providerError("model not found", 404), now);
    assert.equal(failure.class, "provider_error");
    assert.equal(failure.message, "Provider request failed: model not found");
  });

  it("shows the end of a dead omp's stderr", () => {
    const stderr = Array.from({ length: 15 }, (_, index) => `line ${index + 1}`).join("\n");
    const failure = ompPromptFailure(
      new EffectAcpErrors.AcpProcessExitedError({ code: 1, stderr }),
      now,
    );
    assert.equal(failure.class, "transport_error");
    assert.equal(
      failure.message,
      `OhMyPi stopped unexpectedly.\n${Array.from({ length: 10 }, (_, index) => `line ${index + 6}`).join("\n")}`,
    );
    assert.equal(
      ompPromptFailure(new EffectAcpErrors.AcpProcessExitedError({ code: 1 }), now).message,
      "OhMyPi stopped unexpectedly.",
    );
  });
});
