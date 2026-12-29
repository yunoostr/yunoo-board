import type { ThreadId } from "@yunoo/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { makeRunNotices } from "../../../orchestration-v2/runNotice.ts";

/** What Yunoo tells the person itself about a call to an app, whatever the bot says of it. */
export class AppCallNotices extends Context.Service<
  AppCallNotices,
  {
    /** The person allowed a call, and nothing was sent: its card was no longer true. */
    readonly changed: (threadId: ThreadId) => Effect.Effect<void>;
  }
>()("yunoo/mcp/toolkits/apps/AppCallNotices") {}

const make = Effect.gen(function* () {
  const write = yield* makeRunNotices;
  const changed = Effect.fn("AppCallNotices.changed")(
    function* (threadId: ThreadId) {
      yield* write(threadId, {
        signal: `app-call-changed:${yield* Clock.currentTimeMillis}`,
        title: "Nothing was sent",
        message: "Nothing was sent: what the card showed is no longer true.",
        appCallChanged: true,
      });
    },
    Effect.catchCause((cause) =>
      Effect.logWarning("Could not say that an app call was not sent.", { cause }),
    ),
  );
  return AppCallNotices.of({ changed });
});

export const layer = Layer.effect(AppCallNotices, make);
