import type { ThreadId } from "@yunoo/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";

import * as ServerSettings from "../serverSettings.ts";
import { makeRunNotices } from "../orchestration-v2/runNotice.ts";

export class McpSignInNotices extends Context.Service<
  McpSignInNotices,
  {
    /**
     * Shows the thread a Sign in notice for a server yunoo holds no usable grant for. The agent's
     * own client never sees the upstream, so only yunoo can ask; once per run, and never for a
     * server whose notice the user turned off. `requested` marks the sign-in that finishes a
     * server an agent just added for the user, which always shows.
     */
    readonly announce: (
      threadId: ThreadId,
      server: string,
      requested?: boolean,
    ) => Effect.Effect<void>;
  }
>()("yunoo/mcp/McpSignInNotices") {}

const make = Effect.gen(function* () {
  const write = yield* makeRunNotices;
  const settings = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
  const announce = Effect.fn("McpSignInNotices.announce")(
    function* (threadId: ThreadId, server: string, requested?: boolean) {
      if (!requested && (yield* ServerSettings.mcpSignInNoticeDismissed(settings, server))) return;
      yield* write(threadId, {
        signal: `mcp-gateway-${requested ? "requested-sign-in" : "sign-in"}:${server}`,
        title: requested ? `Sign in to ${server}` : `MCP server ${server} needs a sign-in`,
        message: requested
          ? `Sign in to ${server} to finish setting it up.`
          : `Sign in to ${server} in yunoo for the agent to use it.`,
        mcpSignIn: requested ? { server, requested: true } : { server },
      });
    },
    (effect, threadId: ThreadId, server: string, _requested?: boolean) =>
      effect.pipe(
        Effect.catch((cause) =>
          Effect.logWarning("mcp-gateway.sign-in-notice-failed", {
            threadId,
            server,
            cause: Predicate.hasProperty(cause, "_tag") ? cause._tag : "unknown",
          }),
        ),
      ),
  );
  return McpSignInNotices.of({ announce });
});

export const layer = Layer.effect(McpSignInNotices, make);
