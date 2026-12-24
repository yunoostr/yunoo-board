import type { WebhookRequest } from "../scheduledTasks/webhookTemplate.ts";

/**
 * Signatures made over the time a call is sent, each with the header that says that time. Both
 * change when it is sent again, so they are set aside only together.
 */
const SIGNED_WITH_TIME: ReadonlyArray<ReadonlyArray<string>> = [
  ["stripe-signature"],
  ["paddle-signature"],
  ["calendly-webhook-signature"],
  ["webhook-signature", "webhook-timestamp"],
  ["svix-signature", "svix-timestamp"],
  ["x-slack-signature", "x-slack-request-timestamp"],
  ["x-zm-signature", "x-zm-request-timestamp"],
  ["x-signature-ed25519", "x-signature-timestamp"],
  ["x-hubspot-signature-v3", "x-hubspot-request-timestamp"],
  ["x-twilio-email-event-webhook-signature", "x-twilio-email-event-webhook-timestamp"],
  ["paypal-transmission-sig", "paypal-transmission-time"],
  ["x-webhook-signature", "x-webhook-timestamp"],
  ["x-signature", "x-timestamp"],
];
const SIGNED_WITH_TIME_IN_QUERY: ReadonlyArray<ReadonlyArray<string>> = [
  ["sign", "timestamp"],
  ["signature", "timestamp"],
];

/** Headers a second sending of the same call changes, by their exact names. */
const NEW_EACH_TIME: ReadonlySet<string> = new Set([
  "date",
  // The connection.
  "connection",
  "keep-alive",
  "content-length",
  "transfer-encoding",
  "te",
  "trailer",
  "upgrade",
  "expect",
  // The relays on the way.
  "via",
  "forwarded",
  "cdn-loop",
  "true-client-ip",
  "x-real-ip",
  "x-client-ip",
  "x-cluster-client-ip",
  "x-forwarded-for",
  "x-forwarded-host",
  "x-forwarded-port",
  "x-forwarded-proto",
  "x-forwarded-scheme",
  "x-forwarded-server",
  "x-original-forwarded-for",
  "x-request-id",
  "x-request-start",
  "cf-connecting-ip",
  "cf-connecting-ipv6",
  "cf-ew-via",
  "cf-ipcountry",
  "cf-ray",
  "cf-visitor",
  "fly-client-ip",
  "fly-forwarded-port",
  "fly-region",
  "fly-request-id",
  "x-amz-cf-id",
  "x-amzn-trace-id",
  "x-envoy-attempt-count",
  "x-envoy-expected-rq-timeout-ms",
  "x-envoy-external-address",
  "x-vercel-forwarded-for",
  "x-vercel-id",
  // Tracing of one sending.
  "traceparent",
  "tracestate",
  "baggage",
  "sentry-trace",
  "uber-trace-id",
  "x-cloud-trace-context",
  "b3",
  "x-b3-traceid",
  "x-b3-spanid",
  "x-b3-parentspanid",
  "x-b3-sampled",
  "x-b3-flags",
  "x-datadog-trace-id",
  "x-datadog-parent-id",
  "x-datadog-sampling-priority",
  "x-datadog-origin",
  "x-datadog-tags",
  // How many times it was sent: Slack, Bitbucket, Jira, Google Cloud Tasks, Hookdeck, Amazon SQS.
  "x-slack-retry-num",
  "x-slack-retry-reason",
  "x-attempt-number",
  "x-atlassian-webhook-retry",
  "x-cloudtasks-taskretrycount",
  "x-cloudtasks-taskexecutioncount",
  "x-cloudtasks-taskpreviousresponse",
  "x-cloudtasks-taskretryreason",
  "x-hookdeck-attempt-count",
  "x-aws-sqsd-receive-count",
]);

const presentIn = (names: ReadonlyArray<string>, schemes: typeof SIGNED_WITH_TIME) =>
  new Set(schemes.filter((scheme) => scheme.every((name) => names.includes(name))).flat());

/**
 * What a call with no id says besides its body, less what a second sending of it changes. A name
 * not known here tells two calls apart: starting twice on one call is better than losing one.
 * `signatureHeader` is the one the automation checks, whatever its name.
 */
export const resentParts = (
  request: Pick<WebhookRequest, "method" | "query" | "headers">,
  signatureHeader: string | undefined,
): ReadonlyArray<string> => {
  const pairs = request.query.split("&").map((pair) => {
    const [name = ""] = new URLSearchParams(pair).keys();
    return { name: name.toLowerCase(), pair };
  });
  const signedQuery = presentIn(
    pairs.map(({ name }) => name),
    SIGNED_WITH_TIME_IN_QUERY,
  );
  const signedHeaders = presentIn(Object.keys(request.headers), SIGNED_WITH_TIME);
  const checked = signatureHeader?.trim().toLowerCase();
  return [
    request.method,
    ...pairs.filter(({ name }) => !signedQuery.has(name)).map(({ pair }) => pair),
    // Apart from the query, whose pairs could be written like a header.
    "",
    ...Object.entries(request.headers)
      .filter(([name]) => name !== checked && !signedHeaders.has(name) && !NEW_EACH_TIME.has(name))
      .map(([name, value]) => `${name}: ${value}`)
      .toSorted(),
  ];
};
