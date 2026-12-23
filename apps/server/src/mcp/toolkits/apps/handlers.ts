import {
  type BotId,
  type OrchestrationV2ThreadShell,
  OrchestratorMcpFailure,
  type ThreadId,
} from "@yunoo/contracts";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as BotAppAccess from "../../../composio/BotAppAccess.ts";
import * as ComposioClient from "../../../composio/ComposioClient.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpClientInput from "../../McpClientInput.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { loadCaller, unavailable } from "../../threadAccess.ts";
import { AppsToolkit } from "./tools.ts";

type Rights = ReadonlyMap<string, BotAppAccess.AppAccess>;
const NONE: Rights = new Map();
// Deeper than any chain of threads opening threads; past it, nothing.
const MAX_CHAIN = 32;

const refused = (message: string) =>
  new OrchestratorMcpFailure({ code: "capability_denied", message });
const failed = (message: string) =>
  new OrchestratorMcpFailure({ code: "orchestration_error", message });

/** What both sides allow: an account both have, at the lower of the two levels. */
const narrow = (rights: Rights, cap: Rights): Rights =>
  new Map(
    [...rights].flatMap(([account, access]) => {
      const other = cap.get(account);
      if (other === undefined) return [];
      return [[account, access === "write" && other === "write" ? "write" : "read"] as const];
    }),
  );

/**
 * The bot a thread acts for, and its rights narrowed by every bot up the chain that opened it: a
 * bot never opens a thread that can do more than itself. A thread without a bot, or whose origin
 * cannot be traced, has nothing.
 */
const rightsOf = Effect.fn("apps.rightsOf")(function* (threadId: ThreadId) {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const access = yield* BotAppAccess.BotAppAccess;
  const shell = (id: ThreadId) => threads.getThreadShell(id).pipe(Effect.mapError(unavailable));
  const rightsFor = (botId: BotId) =>
    access.of(botId).pipe(Effect.mapError((error) => failed(error.message)));

  const own: OrchestrationV2ThreadShell | null = yield* shell(threadId);
  if (own?.botId === undefined) return { botId: undefined, rights: NONE };
  const botId = own.botId;
  let rights = yield* rightsFor(botId);
  const seen = new Set<ThreadId>([threadId]);
  let current: OrchestrationV2ThreadShell = own;
  for (let depth = 0; ; depth++) {
    if (depth >= MAX_CHAIN) return { botId, rights: NONE };
    if (current.originBot !== undefined) {
      rights = narrow(rights, yield* rightsFor(current.originBot.botId));
    }
    const parentId = current.spawnedBy?.threadId;
    if (parentId === undefined) return { botId, rights };
    if (seen.has(parentId)) return { botId, rights: NONE };
    seen.add(parentId);
    const parent = yield* shell(parentId);
    if (parent === null) return { botId, rights: NONE };
    if (parent.botId !== undefined) rights = narrow(rights, yield* rightsFor(parent.botId));
    current = parent;
  }
});

/** The calling bot's thread, or a refusal for anything else. */
const botThread = Effect.fn("apps.botThread")(function* (operation: string) {
  const scope = yield* McpInvocationContext.McpInvocationContext;
  const thread = yield* McpInvocationContext.requireThreadScope(scope, operation);
  const { botId, rights } = yield* rightsOf(thread.thread.threadId);
  if (botId === undefined) return yield* refused("Only a bot's task uses apps.");
  return { threadId: thread.thread.threadId, botId, rights };
});

/** This environment's connected accounts the bot may use. */
const usable = Effect.fn("apps.usable")(function* (rights: Rights) {
  const composio = yield* ComposioClient.ComposioClient;
  if (rights.size === 0) return [];
  const { accounts } = yield* composio.accounts.pipe(
    Effect.mapError((error) => failed(error.message)),
  );
  return accounts.flatMap((account) => {
    const access = rights.get(account.id);
    return account.status === "connected" && access !== undefined ? [{ account, access }] : [];
  });
});

// Tools whose argument names what was looked for, kept as a short label in the history: a search
// or a title, never a message body, an address or a file. Checked in Composio's catalog on
// 23 December 2026.
const LABEL_ARGUMENT: Record<string, string> = {
  GMAIL_FETCH_EMAILS: "query",
  NOTION_SEARCH_NOTION_PAGE: "query",
  GOOGLEDRIVE_FIND_FILE: "q",
  GOOGLECALENDAR_FIND_EVENT: "query",
  SLACK_FIND_CHANNELS: "query",
};
const labelOf = (tool: string, args: Readonly<Record<string, Schema.Json>>): string | null => {
  const name = LABEL_ARGUMENT[tool];
  const value = name === undefined ? undefined : args[name];
  if (typeof value !== "string") return null;
  const label = value
    .replace(/\S+@\S+/g, "…")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .trim();
  return label === "" ? null : label.slice(0, 120);
};

const encodeArguments = Schema.encodeEffect(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json)),
);

const handlers = {
  apps_tools: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const composio = yield* ComposioClient.ComposioClient;
      const { rights } = yield* botThread("apps_tools");
      const mine = (yield* usable(rights)).filter(
        ({ account }) => input.app === undefined || account.app === input.app,
      );
      const tools = yield* Effect.forEach(
        [...new Set(mine.map(({ account }) => account.app))],
        (app) =>
          composio.tools(app).pipe(
            Effect.mapError((error) => failed(error.message)),
            Effect.map((list) => {
              // A tool shows when at least one account of the app allows its kind.
              const writes = mine.some(
                ({ account, access }) => account.app === app && access === "write",
              );
              return list
                .filter((tool) => tool.kind === "read" || writes)
                .map((tool) => ({ app, ...tool }));
            }),
          ),
      );
      return {
        accounts: mine.map(({ account, access }) => ({
          account: account.id,
          app: account.app,
          label: account.label,
          access,
        })),
        tools: tools.flat(),
      };
    }),
  ),
  apps_call: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const composio = yield* ComposioClient.ComposioClient;
      const access = yield* BotAppAccess.BotAppAccess;
      const { threadId, botId, rights } = yield* botThread("apps_call");
      const entry = (yield* usable(rights)).find(({ account }) => account.id === input.account);
      if (entry === undefined) return yield* refused("You have no access to this account.");
      const { account } = entry;
      const tool = (yield* composio
        .tools(account.app)
        .pipe(Effect.mapError((error) => failed(error.message)))).find(
        (candidate) => candidate.name === input.tool,
      );
      const call = {
        botId,
        threadId,
        app: account.app,
        accountId: account.id,
        tool: input.tool,
        kind: tool?.kind ?? "write",
        label: labelOf(input.tool, input.arguments),
      } satisfies BotAppAccess.AppCall;
      const trace = (result: BotAppAccess.AppCallResult) =>
        access.begin(call).pipe(
          Effect.flatMap((callId) => access.finish(callId, result)),
          Effect.ignore,
        );
      if (tool === undefined) {
        yield* trace("refused");
        return yield* refused(`${account.app} has no tool ${input.tool} for you.`);
      }
      if (tool.kind === "write" && entry.access === "read") {
        yield* trace("refused");
        return yield* refused(`You may only read ${account.app} on this account.`);
      }
      if (tool.kind === "write" && (yield* loadCaller()).limits.runtimeMode !== "full-access") {
        const digest = yield* Digest.Digest;
        const args = yield* encodeArguments(input.arguments).pipe(Effect.orDie);
        const hash = yield* digest
          .digest(Digest.sha256, new TextEncoder().encode(args))
          .pipe(Effect.orDie);
        const answer = yield* McpClientInput.askApproval({
          key: "app-write",
          state: `${account.id}:${tool.name}:${Array.from(hash.slice(0, 16), (byte) => byte.toString(16).padStart(2, "0")).join("")}`,
          message: `Allow ${tool.title} on ${account.app}${account.label ? ` (${account.label})` : ""}?`,
        });
        if (answer !== "accepted") {
          if (answer !== "asked") yield* trace("refused");
          return yield* refused(
            answer === "asked"
              ? "The person was asked to allow this call. Try again once they answer."
              : "The person did not allow this call.",
          );
        }
      }
      const callId = yield* access
        .begin(call)
        .pipe(Effect.mapError((error) => failed(error.message)));
      const result = yield* composio
        .execute({
          accountId: account.id,
          app: account.app,
          tool: tool.name,
          arguments: input.arguments,
          access: entry.access,
        })
        .pipe(
          Effect.tapError((error) =>
            access.finish(callId, error.reason === "refused" ? "refused" : "failed"),
          ),
          Effect.mapError((error) =>
            error.reason === "refused" ? refused(error.message) : failed(error.message),
          ),
        );
      yield* access.finish(callId, "ok");
      return { result };
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof AppsToolkit.tools>;

export const layer = McpToolAccess.toLayer(AppsToolkit, handlers);
