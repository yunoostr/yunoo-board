/**
 * What each bot is doing in a design, as it does it. Kept in memory only, and sent to no client yet:
 * the cursor that shows a bot at work reads it from here.
 */
import type { BotId, DesignElementId, ThreadId } from "@yunoo/contracts";
import * as Context from "effect/Context";
import type * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Stream from "effect/Stream";

export interface DesignGesture {
  readonly botId: BotId;
  /** The thread it works from, whose file holds the element. */
  readonly threadId: ThreadId;
  readonly elementId: DesignElementId;
  /**
   * `point`: it looks at the element. `draw`: it just placed it. `write`: it changed its text.
   * `move`: it changed its place. `grab`: it changed something else, or deleted it.
   */
  readonly gesture: "point" | "draw" | "write" | "move" | "grab";
  readonly at: DateTime.Utc;
}

export class DesignGestures extends Context.Service<
  DesignGestures,
  {
    readonly made: (gesture: DesignGesture) => Effect.Effect<void>;
    readonly changes: Stream.Stream<DesignGesture>;
  }
>()("yunoo/mcp/toolkits/design/DesignGestures") {}

export const layer = Layer.effect(
  DesignGestures,
  Effect.gen(function* () {
    // A slow reader misses the oldest: a cursor that is late catches up, and never holds a bot back.
    const gestures = yield* PubSub.sliding<DesignGesture>(256);
    return DesignGestures.of({
      made: Effect.fn("DesignGestures.made")(function* (gesture) {
        yield* PubSub.publish(gestures, gesture);
      }),
      changes: Stream.fromPubSub(gestures),
    });
  }),
);
