import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { HttpClient, HttpClientResponse } from "effect/http";
import * as TestClock from "effect/testing/TestClock";

import { withServiceClock } from "./serviceClock.ts";

it.effect("says how far the service's clock is from this one, from its last dated answer", () =>
  Effect.gen(function* () {
    let date: string | null = null;
    const { client, clockAhead } = withServiceClock(
      HttpClient.make((request) =>
        Effect.sync(() =>
          HttpClientResponse.fromWeb(
            request,
            new Response("", date === null ? {} : { headers: { date } }),
          ),
        ),
      ),
    );
    const answered = (next: string | null) =>
      Effect.map(
        Effect.suspend(() => {
          date = next;
          return client.get("https://tracker.test");
        }),
        clockAhead,
      );
    yield* TestClock.setTime(Date.parse("2026-12-23T09:00:00.400Z"));

    assert.deepStrictEqual(yield* answered(null), {});
    assert.deepStrictEqual(yield* answered("not a date"), {});
    assert.deepStrictEqual(yield* answered("Wed, 23 Dec 2026 08:57:00 GMT"), {
      clockAhead: -180_400,
    });
    assert.deepStrictEqual(yield* answered("Wed, 23 Dec 2026 09:02:00 GMT"), {
      clockAhead: 119_600,
    });
    assert.deepStrictEqual(yield* answered(null), { clockAhead: 119_600 });
  }),
);
