import type { WebhookRequest } from "../scheduledTasks/webhookTemplate.ts";

/** What signs a call anew each time it is sent. */
const SIGNATURE = /signature|hmac|jwt|nonce|^(x-)?sign?$/;
/** When it was sent, next to a signature. Alone, it can be when the event happened. */
const SENT_AT = /(^|[-_])(timestamp|time|ts|sent[-_]at)$/;

/**
 * The other headers that change when a service sends the same call again. All the rest tells two
 * calls apart, headers this list does not know included: starting twice on one call is better
 * than losing one.
 */
const NEW_EACH_TIME: ReadonlyArray<RegExp> = [
  /^(date|authorization|proxy-authorization|cookie)$/,
  // The connection, and the relays on the way.
  /^(connection|keep-alive|content-length|transfer-encoding|te|trailer|upgrade|expect)$/,
  /^(via|forwarded|cdn-loop|true-client-ip|x-(real|client|cluster-client)-ip)$/,
  /^(x-forwarded-|x-envoy-|x-amzn-|x-amz-cf-|x-vercel-|cf-|fly-|tailscale-)/,
  // What follows one sending through the systems it crosses.
  /^(traceparent|tracestate|baggage|sentry-trace|b3|uber-trace-id|x-cloud-trace-context)$/,
  /^(x-)?(request|correlation|trace|span)-id$/,
  /^x-(b3|datadog)-|^x-request-start$/,
  // How many times it was sent.
  /(^|-)(retry|retries|attempts?|redelivery|redelivered)(-|$)/,
];

/**
 * What a call with no id says besides its body, less what a second sending of it changes.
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
  const headers = Object.entries(request.headers);
  const signs = (name: string) =>
    SIGNATURE.test(name) || name === signatureHeader?.trim().toLowerCase();
  const signed = pairs.some(({ name }) => signs(name)) || headers.some(([name]) => signs(name));
  const isKept = (name: string) => !signs(name) && !(signed && SENT_AT.test(name));
  return [
    request.method,
    ...pairs.filter(({ name }) => isKept(name)).map(({ pair }) => pair),
    // Apart from the query, whose pairs could be written like a header.
    "",
    ...headers
      .filter(([name]) => isKept(name) && !NEW_EACH_TIME.some((each) => each.test(name)))
      .map(([name, value]) => `${name}: ${value}`)
      .toSorted(),
  ];
};
