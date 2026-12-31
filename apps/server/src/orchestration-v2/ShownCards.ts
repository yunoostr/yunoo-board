// @effect-diagnostics-next-line nodeBuiltinImport:off -- A synchronous digest inside a pure key.
import * as NodeCrypto from "node:crypto";

import type { OrchestrationV2ShownTarget, RunId, ThreadId } from "@yunoo/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ProjectionStore from "./ProjectionStore.ts";
import { makeRunItems } from "./runNotice.ts";

export interface ShownCard {
  /** The chat that gets the card, and the turn it belongs to, over or not. */
  readonly threadId: ThreadId;
  readonly runId: RunId;
  /** Names what the card leads to: a turn has one card for each. */
  readonly key: string;
  readonly name: string;
  readonly target: OrchestrationV2ShownTarget;
}

/** The key of a card that leads to `what`, an address or a path of any length. */
export const shownKey = (tool: OrchestrationV2ShownTarget["tool"], what: string): string =>
  `${tool}:${NodeCrypto.createHash("sha256").update(what).digest("hex").slice(0, 32)}`;

/** The cards of a chat that lead to what an agent did in one of yunoo's tools. */
export class ShownCards extends Context.Service<
  ShownCards,
  {
    /** Whether the card is in the chat. */
    readonly write: (card: ShownCard) => Effect.Effect<boolean>;
  }
>()("yunoo/orchestration-v2/ShownCards") {}

const make = Effect.gen(function* () {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const writeItem = yield* makeRunItems;
  return ShownCards.of({
    write: Effect.fn("ShownCards.write")(
      function* ({ threadId, runId, key, name, target }: ShownCard) {
        const { runs } = yield* projections.getThreadRecords(threadId, ["runs"], {
          runIds: [runId],
        });
        const run = runs.find(({ id }) => id === runId);
        if (run === undefined) return false;
        yield* writeItem(threadId, run, `shown:${key}`, {
          type: "shown",
          title: null,
          name,
          target,
        });
        return true;
      },
      Effect.catchCause((cause) =>
        Effect.logWarning("a card of the chat could not be written", { cause }).pipe(
          Effect.as(false),
        ),
      ),
    ),
  });
});

export const layer = Layer.effect(ShownCards, make);
