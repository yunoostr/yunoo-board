import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import { HttpClient } from "effect/http";

/**
 * `client`, noting how far the clock of the service it calls is ahead of this computer's, from the
 * `Date` header of its answers: in milliseconds, negative when it is late. That header is cut to
 * the second and read once it arrived, so the gap is never above the real one.
 */
export const withServiceClock = (client: HttpClient.HttpClient) => {
  let ahead: number | undefined;
  return {
    client: HttpClient.tap(client, (response) =>
      Effect.map(Clock.currentTimeMillis, (now) => {
        const at = Date.parse(response.headers["date"] ?? "");
        if (!Number.isNaN(at)) ahead = at - now;
      }),
    ),
    /** What the last answer that said it gave. */
    clockAhead: () => (ahead === undefined ? {} : { clockAhead: ahead }),
  };
};
