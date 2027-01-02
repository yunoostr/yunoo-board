import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { OrchestratorProjectionError } from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { ReportDelivery } from "../orchestration-v2/ReportDelivery.ts";
import * as Bots from "./Bots.ts";
import { ownerRequest } from "./ownerRequest.ts";
import { type Threads, unattended } from "./threadChain.ts";

/** Lets a report join a turn of its main chat unless the turn could do less with it, now or later. */
export const layer = Layer.effect(
  ReportDelivery,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const bots = yield* Bots.Bots;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const threads: Threads = {
      getThreadShell: (threadId) =>
        projections
          .getThreadShell(threadId)
          .pipe(Effect.mapError((cause) => new OrchestratorProjectionError({ threadId, cause }))),
    };
    return {
      mayJoin: Effect.fn("BotReportDelivery.mayJoin")(
        function* ({ threadId, childThreadId, sentAt }) {
          const main = yield* threads.getThreadShell(threadId);
          if (main?.botId === undefined) return false;
          const bot = yield* bots.get(main.botId);
          if (bot.createsBots === true) {
            // The owner may still write in a turn that is not theirs yet.
            const request = yield* ownerRequest(threads, main, bot.mainThreadId);
            if (request.type === "owner" || !request.hasOthers) return false;
          }
          if ((yield* unattended(threads, main)) !== null) return true;
          const handed = [sentAt, yield* DateTime.now].map((at) => ({
            id: childThreadId,
            until: DateTime.formatIso(at),
          }));
          return (yield* unattended(threads, main, handed)) === null;
        },
        Effect.provideService(SqlClient.SqlClient, sql),
        (effect, { threadId, childThreadId }) =>
          effect.pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning("a thread's report waits: its effect on the turn is not known", {
                threadId,
                childThreadId,
                cause,
              }).pipe(Effect.as(false)),
            ),
          ),
      ),
    };
  }),
);
