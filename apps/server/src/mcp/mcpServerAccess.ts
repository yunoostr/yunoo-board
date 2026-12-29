import {
  type BotId,
  type McpServerAccess,
  McpServerAccessError,
  type McpServerSetAccessInput,
  type OrchestrationV2OriginBot,
  type ServerSettings,
} from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as Bots from "../bots/Bots.ts";
import * as Settings from "../serverSettings.ts";

/**
 * Whose tools are being resolved. `anyone` lists what the environment has, for no thread in
 * particular; `unknown` is a thread whose bot can't be told, which gets no server kept for some.
 */
export type McpServerHolder =
  | { readonly kind: "anyone" }
  | { readonly kind: "no-bot" }
  | { readonly kind: "bot"; readonly id: BotId; readonly createdAt: string }
  | { readonly kind: "unknown" };

/** The one rule for who gets a server. Without a choice of the owner's, everyone does. */
export const mayUseMcpServer = (access: McpServerAccess | undefined, holder: McpServerHolder) => {
  if (access === undefined || holder.kind === "anyone") return true;
  if (holder.kind === "no-bot") return access.withoutBot;
  return (
    holder.kind === "bot" &&
    access.bots.some((bot) => bot.id === holder.id && bot.since === holder.createdAt)
  );
};

export interface McpServerThread {
  readonly botId?: BotId | undefined;
  readonly originBot?: OrchestrationV2OriginBot | undefined;
}

/**
 * The bot behind a thread, its own or the one whose work it was opened from. It is read only when
 * the owner kept a server for some, so a bot that can't be read changes nothing until then.
 */
export const mcpServerHolder = Effect.fn("mcpServerHolder")(function* (
  settings: ServerSettings,
  thread: McpServerThread,
  bots: Option.Option<Pick<Bots.Bots["Service"], "get">>,
): Effect.fn.Return<McpServerHolder> {
  // A linked machine's bot names none here, even one with the same id.
  const linked = thread.botId === undefined && thread.originBot?.linkSessionId !== undefined;
  const botId = thread.botId ?? thread.originBot?.botId;
  if (botId === undefined) return { kind: "no-bot" };
  if (linked || Option.isNone(bots)) return { kind: "unknown" };
  if (
    Object.keys(settings.keptMcpServerAccess).length === 0 &&
    Object.values(settings.mcpServers).every((server) => server.access === undefined)
  ) {
    return { kind: "unknown" };
  }
  const bot = yield* bots.value.get(botId).pipe(Effect.option);
  // Without its settings, its creation date comes from its folder and proves nothing.
  return Option.isNone(bot) || bot.value.settingsNotice !== undefined
    ? { kind: "unknown" }
    : { kind: "bot", id: botId, createdAt: bot.value.createdAt };
});

/** Saves the owner's choice of bots for a server, each of them checked to be the one they saw. */
export const setMcpServerAccess = Effect.fn("setMcpServerAccess")(function* (
  input: McpServerSetAccessInput,
) {
  const settings = yield* Settings.ServerSettingsService;
  const bots = yield* Bots.Bots;
  const seen = input.seen ?? undefined;
  const chosen = new Map(input.access?.bots.map((bot) => [bot.id, bot.since]));
  yield* Effect.forEach(
    chosen,
    ([id, since]) => {
      // One that already has the server keeps it, even while its file can't be read.
      if (seen?.bots.some((bot) => bot.id === id && bot.since === since)) return Effect.void;
      return bots.get(id).pipe(
        Effect.mapError(
          (error) =>
            new McpServerAccessError({
              reason: error._tag === "BotNotFoundError" ? "bot-gone" : "unavailable",
            }),
        ),
        Effect.filterOrFail(
          (bot) => bot.settingsNotice === undefined && bot.createdAt === since,
          () => new McpServerAccessError({ reason: "bot-gone" }),
        ),
      );
    },
    { discard: true },
  );
  yield* settings.updateMcpServerAccess(
    input.server,
    seen,
    input.access === null
      ? undefined
      : {
          bots: [...chosen].map(([id, since]) => ({ id, since })),
          withoutBot: input.access.withoutBot,
        },
  );
});
