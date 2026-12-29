// The services of threads for a machine of tests: they keep what is sent in the database of the
// server that sends it.
import { ThreadId } from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { OLD_TASK } from "../../automations/testing/oldTasks.ts";
import * as Bots from "../../bots/Bots.ts";
import * as ThreadLaunchService from "../../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import type { AtSend } from "./taskMachine.ts";

/** What the thread service did, in the database it shares with the tasks, as the real one does. */
export interface Sent {
  readonly command: string;
  readonly thread: string;
  readonly text: string;
}
export const sentNow = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql<Sent>`SELECT command, thread, text FROM test_sent ORDER BY rowid`;
});

/** Takes each command once, and answers a repeat with what the first one did. */
export const layerThreads = (atSend: AtSend) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`
        CREATE TABLE IF NOT EXISTS test_sent (command TEXT PRIMARY KEY, thread TEXT, text TEXT)
      `;
      const take = Effect.fnUntraced(function* (command: string, thread: string, text: string) {
        yield* atSend("before");
        yield* sql`
          INSERT INTO test_sent (command, thread, text) VALUES (${command}, ${thread}, ${text})
          ON CONFLICT DO NOTHING
        `.pipe(Effect.orDie);
        yield* atSend("after");
      });
      return Layer.mergeAll(
        Layer.mock(Bots.Bots)({
          get: () =>
            Effect.succeed({ name: "Hugo", effort: null, permissions: "full-access" } as never),
        }),
        Layer.mock(ThreadLaunchService.ThreadLaunchService)({
          botsWorkspace: () => Effect.succeedNone,
          isNonGitProject: () => Effect.succeed(false),
          launch: (input) => {
            const threadId = ThreadId.make(`thread-of:${input.commandId}`);
            const { text } = input.initialMessage!;
            const as = input.botId === undefined ? "" : `${input.botId}, ${input.runtimeMode}: `;
            return Effect.as(take(input.commandId!, threadId, `${as}${text}`), {
              threadId,
              resumed: false,
            } as never);
          },
        }),
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          sendToThread: ({ commandId, text, threadId }) =>
            Effect.as(take(commandId, threadId, text), {} as never),
          getThreadShell: () =>
            Effect.succeed({
              projectId: OLD_TASK.project_id,
              deletedAt: null,
              archivedAt: null,
            } as never),
          getThreadRecords: () =>
            Effect.succeed({ runs: [], providerThreads: [], messages: [] } as never),
          getProjectThreadRecords: () => Effect.succeed({ runs: [] } as never),
        }),
      );
    }),
  );
