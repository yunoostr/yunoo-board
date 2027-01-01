import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";

import { EnvironmentAuthInvalidError } from "@yunoo/contracts";
import { bootstrapRemoteBearerSession, issueRemoteWebSocketTicket } from "./remote.ts";
import { fetchRemoteEnvironmentDescriptor } from "../environment/descriptor.ts";
import * as RpcHttp from "../rpc/http.ts";

const isEnvironmentAuthInvalidError = Schema.is(EnvironmentAuthInvalidError);

type FetchCall = readonly [input: RequestInfo | URL, init: RequestInit];

const recordedFetch = (...responses: ReadonlyArray<Response>) => {
  const calls: Array<FetchCall> = [];
  let responseIndex = 0;
  const fetchFn = ((input, init) => {
    calls.push([input, init ?? {}]);
    const response = responses[responseIndex++];
    if (!response) {
      return Promise.reject(new Error("Unexpected fetch call"));
    }
    return Promise.resolve(response);
  }) satisfies typeof fetch;

  return { fetchFn, calls };
};

/** Requests that settle only when the test says so. */
const pendingFetch = () => {
  const attempts: Array<{
    readonly cache: RequestCache | undefined;
    readonly signal: AbortSignal | null | undefined;
    readonly resolve: (response: Response) => void;
    readonly reject: (error: Error) => void;
  }> = [];
  const fetchFn = ((_input, init) =>
    new Promise<Response>((resolve, reject) => {
      attempts.push({ cache: init?.cache, signal: init?.signal, resolve, reject });
    })) satisfies typeof fetch;
  return { attempts, fetchFn };
};

const descriptorResponse = (label: string) =>
  Response.json({
    environmentId: "environment-remote",
    label,
    platform: { os: "linux", arch: "x64" },
    serverVersion: "0.0.0-test",
    capabilities: { repositoryIdentity: true },
  });

const provideRemoteHttp = (fetchFn: typeof fetch) =>
  Effect.provide(RpcHttp.layerRemoteHttpClient(fetchFn));

const expectFetchCall = (
  calls: ReadonlyArray<FetchCall>,
  index: number,
  expected: {
    readonly url: string;
    readonly method: string;
    readonly headers?: Record<string, string>;
    readonly body?: string;
  },
): void => {
  const call = calls[index - 1];
  expect(call).toBeDefined();
  if (!call) {
    return;
  }

  const [url, init] = call;
  expect(String(url)).toBe(expected.url);
  expect(init).toEqual(
    expect.objectContaining({
      method: expected.method,
    }),
  );
  expect(init.headers).toEqual(expect.objectContaining(expected.headers ?? {}));

  if ("body" in expected) {
    const body = init.body;
    if (typeof body === "string") {
      expect(body).toBe(expected.body);
    } else if (body instanceof Uint8Array) {
      expect(new TextDecoder().decode(body)).toBe(expected.body);
    } else {
      throw new Error("Expected fetch request body");
    }
  }
};

describe("remote environment authorization", () => {
  it.effect("allows a client to explicitly narrow a pairing grant", () =>
    Effect.gen(function* () {
      const fetch = recordedFetch(
        Response.json(
          {
            access_token: "read-only-token",
            issued_token_type: "urn:ietf:params:oauth:token-type:access_token",
            token_type: "Bearer",
            expires_in: 3600,
            scope: "orchestration:read",
          },
          { status: 200 },
        ),
      );

      yield* bootstrapRemoteBearerSession({
        httpBaseUrl: "https://remote.example.com/",
        credential: "pairing-token",
        scopes: ["orchestration:read"],
      }).pipe(provideRemoteHttp(fetch.fetchFn));

      expectFetchCall(fetch.calls, 1, {
        url: "https://remote.example.com/oauth/token",
        method: "POST",
        body: "grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Atoken-exchange&subject_token=pairing-token&subject_token_type=urn%3Ayunoo%3Aparams%3Aoauth%3Atoken-type%3Aenvironment-bootstrap&requested_token_type=urn%3Aietf%3Aparams%3Aoauth%3Atoken-type%3Aaccess_token&scope=orchestration%3Aread",
      });
    }),
  );

  it.effect("revives declared typed errors from remote auth failures", () =>
    Effect.gen(function* () {
      const fetch = recordedFetch(
        Response.json(
          {
            _tag: "EnvironmentAuthInvalidError",
            code: "auth_invalid",
            reason: "missing_credential",
            traceId: "trace-auth-test",
          },
          { status: 401 },
        ),
      );

      const error = yield* issueRemoteWebSocketTicket({
        httpBaseUrl: "https://remote.example.com/",
        bearerToken: "expired-token",
      }).pipe(provideRemoteHttp(fetch.fetchFn), Effect.flip);

      expect(isEnvironmentAuthInvalidError(error)).toBe(true);
      if (isEnvironmentAuthInvalidError(error)) {
        expect(error.reason).toBe("missing_credential");
        expect(error.traceId).toBe("trace-auth-test");
      }
    }),
  );

  const readDescriptor = (fetchFn: typeof fetch, hedge?: boolean) =>
    fetchRemoteEnvironmentDescriptor({
      httpBaseUrl: "http://remote.example.com/",
      ...(hedge === undefined ? {} : { hedge }),
    }).pipe(provideRemoteHttp(fetchFn), Effect.forkChild({ startImmediately: true }));

  it.effect("hedges a hung descriptor request and keeps waiting for a success", () =>
    Effect.gen(function* () {
      const { attempts, fetchFn } = pendingFetch();
      const fiber = yield* readDescriptor(fetchFn);

      yield* TestClock.adjust("1999 millis");
      expect(attempts).toHaveLength(1);
      yield* TestClock.adjust("1 millis");
      // Chrome holds a second cacheable GET until the first one settles.
      expect(attempts.map(({ cache }) => cache)).toEqual([undefined, "no-store"]);

      // A failure after the hedge starts must not cancel the attempt that is about to succeed.
      attempts[0]?.reject(new TypeError("Network request failed"));
      attempts[1]?.resolve(descriptorResponse("Second"));
      expect(yield* Fiber.join(fiber)).toMatchObject({ label: "Second" });
    }),
  );

  it.effect("keeps a slow first request, and drops the hedge once it answers", () =>
    Effect.gen(function* () {
      const { attempts, fetchFn } = pendingFetch();
      const fiber = yield* readDescriptor(fetchFn);
      yield* TestClock.adjust("9 seconds");
      expect(attempts).toHaveLength(2);
      expect(attempts[0]?.signal?.aborted).toBe(false);

      attempts[0]?.resolve(descriptorResponse("First"));
      expect(yield* Fiber.join(fiber)).toMatchObject({ label: "First" });
      expect(attempts[1]?.signal?.aborted).toBe(true);
    }),
  );

  it.effect("sends one descriptor request when it settles in time or is not hedged", () =>
    Effect.gen(function* () {
      const quick = pendingFetch();
      const refused = pendingFetch();
      const check = pendingFetch();
      const quickFiber = yield* readDescriptor(quick.fetchFn);
      const refusedFiber = yield* readDescriptor(refused.fetchFn);
      const checkFiber = yield* readDescriptor(check.fetchFn, false);
      yield* TestClock.adjust("1999 millis");
      quick.attempts[0]?.resolve(descriptorResponse("Quick"));
      refused.attempts[0]?.reject(new TypeError("Connection refused"));
      expect(yield* Fiber.join(quickFiber)).toMatchObject({ label: "Quick" });
      expect(yield* Fiber.join(refusedFiber).pipe(Effect.flip)).toMatchObject({
        _tag: "RemoteEnvironmentAuthFetchError",
      });
      yield* TestClock.adjust("10 seconds");
      expect(yield* Fiber.join(checkFiber).pipe(Effect.flip)).toMatchObject({
        _tag: "RemoteEnvironmentAuthTimeoutError",
      });
      for (const { attempts } of [quick, refused, check]) expect(attempts).toHaveLength(1);
    }),
  );

  it.effect("never sends a one-time pairing code twice, however long its request hangs", () =>
    Effect.gen(function* () {
      const { attempts, fetchFn } = pendingFetch();
      const fiber = yield* bootstrapRemoteBearerSession({
        httpBaseUrl: "https://remote.example.com/",
        credential: "pairing-token",
      }).pipe(
        provideRemoteHttp(fetchFn),
        Effect.flip,
        Effect.forkChild({ startImmediately: true }),
      );
      yield* TestClock.adjust("60 seconds");
      expect(yield* Fiber.join(fiber)).toMatchObject({ _tag: "RemoteEnvironmentAuthTimeoutError" });
      expect(attempts).toHaveLength(1);
    }),
  );
});
