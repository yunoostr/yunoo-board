import type { AppAccess, AppCallApproval, BotId } from "@yunoo/contracts";
import { appAccountName } from "@yunoo/shared/appAccountName";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";

import * as Bots from "../../../bots/Bots.ts";
import * as AtelierApps from "../../../composio/AtelierApps.ts";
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
  // Names only: without them the app reads by its slug, and the account is said to be unsure.
  const { apps, accounts } = yield* composio.lastKnown.pipe(
    Effect.orElseSucceed(() => ({ apps: [], accounts: [] })),
  );
  const accountName = appAccountName(
    account.id,
    accounts
      .filter((other) => other.app === account.app && AtelierApps.isShown(other))
      .map(({ id, label, createdAt }) => ({ id, label, connectedAt: createdAt })),
  );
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
    account: accountName ?? { label: account.label, unsure: true },
    tool: { name: tool.name, title: tool.title, kind: tool.kind },
    arguments: call.arguments,
  };
  const message = approvalText(appCall, account.id);
  return message === null ? null : { message, appCall };
});
