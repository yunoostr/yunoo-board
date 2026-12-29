import type { AppAccess, AppCallApproval, BotId } from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";

import * as Bots from "../../../bots/Bots.ts";
import * as BotAppAccess from "../../../composio/BotAppAccess.ts";
import * as ComposioClient from "../../../composio/ComposioClient.ts";
import { approvalText } from "./approvalText.ts";

/** What the person is asked for one call: the whole of it as text and as data, or null when it is too much to read. */
export const appCallRequest = Effect.fn("apps.appCallRequest")(function* (call: {
  readonly botId: BotId;
  readonly upstream: ReadonlyArray<{
    readonly botId: BotId;
    readonly rights: ReadonlyMap<string, AppAccess>;
  }>;
  readonly account: ComposioClient.ComposioAccount;
  readonly tool: {
    readonly name: string;
    readonly title: string;
    readonly kind: AppAccess;
  };
  readonly arguments: Readonly<Record<string, Schema.Json>>;
}) {
  const composio = yield* ComposioClient.ComposioClient;
  const bots = yield* Bots.Bots;
  const named = (id: BotId) =>
    bots.get(id).pipe(
      Effect.map((details) => ({ id, name: details.name })),
      Effect.orElseSucceed(() => ({ id, name: id })),
    );
  const { account, tool } = call;
  // Names only: without them the app reads by its slug and the account by its label.
  const { apps, accounts } = yield* composio.lastKnown.pipe(
    Effect.orElseSucceed(() => ({ apps: [], accounts: [] })),
  );
  const siblings = accounts.filter(({ app }) => app === account.app);
  const alike = siblings.filter(({ label }) => label === account.label);
  const rank = siblings.findIndex(({ id }) => id === account.id) + 1;
  const appCall: AppCallApproval = {
    bot: yield* named(call.botId),
    askers: yield* Effect.forEach(call.upstream, ({ botId, rights }) =>
      named(botId).pipe(
        Effect.map((bot) => ({
          ...bot,
          allowed: BotAppAccess.allows(rights.get(account.id), tool.kind),
        })),
      ),
    ),
    app: {
      slug: account.app,
      name: apps.find(({ slug }) => slug === account.app)?.name ?? account.app,
    },
    account: {
      label: account.label,
      ...(rank > 0 && alike.length > 1 ? { number: rank } : {}),
    },
    tool: { name: tool.name, title: tool.title, kind: tool.kind },
    arguments: call.arguments,
  };
  const message = approvalText(appCall, account.id);
  return message === null ? null : { message, appCall };
});
