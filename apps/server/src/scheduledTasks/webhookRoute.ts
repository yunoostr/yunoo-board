import { EnvironmentHttpApi } from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import type * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";

import * as AutomationHooks from "../automations/AutomationHooks.ts";
import * as Metrics from "../observability/Metrics.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as Workflows from "../workflows/Workflows.ts";
import * as ScheduledTaskService from "./ScheduledTaskService.ts";
import { type IntakeRefusal, WEBHOOK_MAX_BODY_BYTES, WebhookIntake } from "./WebhookIntake.ts";

const WEBHOOK_OUTCOME_HEADER = "x-yunoo-hook-outcome";

const json = (
  status: number,
  body: Record<string, string>,
  outcome: string,
  headers?: Record<string, string>,
) =>
  HttpServerResponse.jsonUnsafe(body, {
    status,
    headers: { ...headers, [WEBHOOK_OUTCOME_HEADER]: outcome },
  });

/** A request's headers as a call keeps them. Webhook senders use no cookies, so it carries none. */
const callHeaders = (request: HttpServerRequest.HttpServerRequest) => {
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(request.headers)) {
    if (typeof value === "string" && name.toLowerCase() !== "cookie") {
      headers[name.toLowerCase()] = value;
    }
  }
  return headers;
};

const callQuery = (request: HttpServerRequest.HttpServerRequest) => {
  const at = request.url.indexOf("?");
  return at === -1 ? "" : request.url.slice(at + 1);
};

/** Decoded once it is asked for: a call signed wrong costs no more than its signature. */
const lazyText = (body: Uint8Array) => {
  let decoded: string | undefined;
  return () => (decoded ??= new TextDecoder().decode(body));
};

const countOutcome = (outcome: string) =>
  Metrics.increment(Metrics.webhookDeliveriesTotal, { outcome });

/** Why a call was not read, as its sender is told. */
export const intakeRefused = Effect.fnUntraced(function* (refusal: IntakeRefusal) {
  yield* countOutcome(refusal);
  switch (refusal) {
    case "not_found":
      return json(404, { error: "hook_not_found" }, refusal);
    case "rate_limited":
      return json(429, { error: refusal }, refusal, { "retry-after": "60" });
    case "body_too_large":
      return json(413, { error: "body_too_large_or_unreadable" }, refusal);
    case "timed_out":
      return json(408, { error: refusal }, refusal);
    case "error":
      return json(503, { error: "try_again" }, refusal, { "retry-after": "60" });
  }
});

/** Gives a call to the automation at an address, and what its sender is told. */
export const answerAutomationCall = Effect.fnUntraced(function* (
  hooks: AutomationHooks.AutomationHooks["Service"],
  params: { readonly hookId: string; readonly token: string },
  request: HttpServerRequest.HttpServerRequest,
  body: Uint8Array,
  isFromInternet = false,
) {
  const bodyText = lazyText(body);
  // Answered only once the run is stored, so a sender that hears nothing may send again.
  const outcome = yield* hooks.deliver({
    hookId: params.hookId,
    token: params.token,
    method: request.method,
    query: callQuery(request),
    headers: callHeaders(request),
    body,
    get bodyText() {
      return bodyText();
    },
    ...(isFromInternet ? { isFromInternet } : {}),
  });
  yield* countOutcome(outcome);
  switch (outcome) {
    case "accepted":
    case "duplicate":
      return json(202, { status: outcome }, outcome);
    case "not_found":
      return json(404, { error: "hook_not_found" }, outcome);
    case "rejected_signature":
      return json(401, { error: "invalid_signature" }, outcome);
    case "disabled":
      return json(409, { error: "hook_disabled" }, outcome);
    case "rate_limited":
    case "queue_full":
      return json(429, { error: outcome }, outcome, { "retry-after": "60" });
    case "error":
      return json(503, { error: "try_again" }, outcome, { "retry-after": "60" });
  }
});

export const layer = HttpApiBuilder.group(
  EnvironmentHttpApi,
  "webhooks",
  Effect.fnUntraced(function* (handlers) {
    const scheduledTasks = yield* ScheduledTaskService.ScheduledTaskService;
    const workflows = yield* Workflows.Workflows;
    const managedPolicy = yield* ManagedPolicy.ManagedPolicy;
    const intake = yield* WebhookIntake;
    // Absent in tests of the other hooks: an automation's address is then unknown.
    const automationHooks = yield* Effect.serviceOption(AutomationHooks.AutomationHooks);
    /**
     * The endpoint is raw so the signature is checked over the exact body
     * bytes, read only once the token is right; the service checks both.
     */
    const handler = Effect.fnUntraced(function* ({
      params,
      request,
    }: {
      readonly params: { readonly hookId: string; readonly token: string };
      readonly request: HttpServerRequest.HttpServerRequest;
    }) {
      // The router answers HEAD with the GET route; link checkers probe with HEAD.
      if (request.method === "HEAD") {
        return json(405, { error: "method_not_allowed" }, "method_not_allowed", {
          allow: "GET, POST, PUT, PATCH",
        });
      }
      if (ManagedPolicy.deniedBy(managedPolicy, "webhookTasks") !== undefined) {
        yield* countOutcome("blocked_by_policy");
        return json(403, { error: "blocked_by_policy" }, "blocked_by_policy");
      }
      const contentLength = Number(request.headers["content-length"] ?? "0");
      if (!Number.isFinite(contentLength) || contentLength > WEBHOOK_MAX_BODY_BYTES) {
        return json(413, { error: "body_too_large" }, "body_too_large");
      }
      const read = yield* intake.read(params, request).pipe(Effect.result, Effect.interruptible);
      if (Result.isFailure(read)) return yield* intakeRefused(read.failure);
      const body = read.success;
      if (params.hookId.startsWith(AutomationHooks.HOOK_PREFIX) && Option.isSome(automationHooks)) {
        return yield* answerAutomationCall(automationHooks.value, params, request, body);
      }
      const bodyText = lazyText(body);
      const headers = callHeaders(request);
      if (params.hookId.startsWith(Workflows.HOOK_PREFIX)) {
        // Answered only once the run is stored, so a sender that hears nothing may send again.
        const started = yield* workflows
          .deliver({
            hookId: params.hookId,
            token: params.token,
            request: {
              method: request.method,
              headers,
              query: callQuery(request),
              get body() {
                return bodyText();
              },
            },
          })
          .pipe(Effect.result);
        if (Result.isFailure(started)) {
          if (started.failure._tag === "WorkflowInputError") {
            return json(
              400,
              { error: "invalid_request", problem: started.failure.problem },
              "invalid",
            );
          }
          if (started.failure._tag === "WorkflowsStoppingError") {
            return json(503, { error: "try_again" }, "error", { "retry-after": "60" });
          }
          if (started.failure._tag === "WorkflowHookBusyError") {
            return json(429, { error: "rate_limited" }, "rate_limited", { "retry-after": "60" });
          }
          yield* Effect.logWarning("Workflow hook delivery failed", { hookId: params.hookId });
          return json(500, { error: "internal_error" }, "error");
        }
        return Option.isNone(started.success)
          ? json(404, { error: "hook_not_found" }, "not_found")
          : json(202, { runId: started.success.value.runId }, "accepted");
      }
      const result = yield* scheduledTasks
        .triggerWebhook({
          hookId: params.hookId,
          token: params.token,
          method: request.method,
          path: `${ScheduledTaskService.WEBHOOK_ROUTE_PREFIX}/${encodeURIComponent(params.hookId)}`,
          query: callQuery(request),
          headers,
          body,
          get bodyText() {
            return bodyText();
          },
        })
        .pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Webhook delivery failed").pipe(
              Effect.annotateLogs({ hookId: params.hookId }),
              Effect.andThen(Effect.logDebug("Webhook delivery failure cause", { cause })),
              Effect.as({ _tag: "error" as const }),
            ),
          ),
          Effect.interruptible,
        );

      switch (result._tag) {
        case "accepted":
          return json(202, { deliveryId: result.deliveryId }, result.outcome);
        case "not_found":
          return json(404, { error: "hook_not_found" }, "not_found");
        case "rejected_signature":
          return json(401, { error: "invalid_signature" }, "rejected_signature");
        case "disabled":
          return json(409, { error: "hook_disabled" }, "disabled");
        case "blocked_by_policy":
          return json(403, { error: "blocked_by_policy" }, "blocked_by_policy");
        case "rate_limited":
          return json(429, { error: result.outcome }, result.outcome);
        case "expired":
          // Skipped as the task asks: an error has senders try again, and a 410 makes some of them
          // stop calling the address for good.
          return json(202, { skipped: "delivery_too_old" }, "expired");
        case "error":
          return json(500, { error: "internal_error" }, "error");
      }
    });
    // A server that stops interrupts its requests: one whose run is stored still says so. What is
    // cut short is reading a request, the wait for what takes it in, and starting a scheduled task.
    const whole = { uninterruptible: true };
    return handlers
      .handleRaw("webhookPost", handler, whole)
      .handleRaw("webhookPut", handler, whole)
      .handleRaw("webhookPatch", handler, whole)
      .handleRaw("webhookGet", handler, whole);
  }),
);
