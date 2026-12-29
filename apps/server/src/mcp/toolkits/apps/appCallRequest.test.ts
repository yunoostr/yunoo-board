import { assert, describe, it } from "@effect/vitest";
import { BotId, BotNotFoundError } from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as Bots from "../../../bots/Bots.ts";
import * as ComposioClient from "../../../composio/ComposioClient.ts";
import { appCallRequest } from "./appCallRequest.ts";

const account = (
  id: string,
  label: string | null = null,
  status: ComposioClient.ComposioAccountStatus = "connected",
  app = "gmail",
): ComposioClient.ComposioAccount => ({
  id,
  app,
  status,
  label,
  createdAt: "2026-12-23T00:00:00.000Z",
});

/** The account as the person reads it, for a call that uses `used`. */
const shown = (
  used: ComposioClient.ComposioAccount,
  known: ReadonlyArray<ComposioClient.ComposioAccount> | null,
) =>
  appCallRequest({
    botId: BotId.make("plume"),
    upstream: [],
    account: used,
    tool: { name: "GMAIL_SEND_EMAIL", title: "Send Email", kind: "write" },
    arguments: {},
  }).pipe(
    Effect.map((request) => [request!.appCall.account, request!.message.split("\n")[0]]),
    Effect.provide(
      Layer.mergeAll(
        Layer.mock(Bots.Bots)({
          get: (id) => Effect.fail(new BotNotFoundError({ id })),
        }),
        Layer.mock(ComposioClient.ComposioClient)({
          connected: () => true,
          lastKnown:
            known === null
              ? Effect.fail(new ComposioClient.ComposioError({ reason: "unavailable" }))
              : Effect.succeed({ apps: [], accounts: known, keySavedAt: null }),
        }),
      ),
    ),
  );
const asks = (where: string) => `"plume" wants to use "Send Email" on "gmail"${where}.`;

describe("appCallRequest", () => {
  it.effect("numbers an account as the Atelier does, without those it does not list", () =>
    Effect.gen(function* () {
      const [first, second] = [account("ca_1"), account("ca_2")];
      const hidden = [
        account("ca_failed", null, "failed"),
        account("ca_waiting", null, "connecting"),
        account("ca_notion", null, "connected", "notion"),
      ];
      assert.deepStrictEqual(yield* shown(first, [...hidden, first, second]), [
        { label: null, number: 1 },
        asks(" (account 1)"),
      ]);
      // An expired one is listed there, so it counts.
      const expired = {
        ...account("ca_expired", null, "expired"),
        createdAt: "2026-12-01T00:00:00.000Z",
      };
      assert.deepStrictEqual(yield* shown(first, [expired, first]), [
        { label: null, number: 2 },
        asks(" (account 2)"),
      ]);
      assert.deepStrictEqual(yield* shown(first, [...hidden, first]), [{ label: null }, asks("")]);
    }),
  );

  it.effect("numbers an account with no name beside one that has one", () =>
    Effect.gen(function* () {
      const [named, unnamed] = [account("ca_1", "pro"), account("ca_2")];
      assert.deepStrictEqual(yield* shown(unnamed, [named, unnamed]), [
        { label: null, number: 2 },
        asks(" (account 2)"),
      ]);
      assert.deepStrictEqual(yield* shown(named, [named, unnamed]), [
        { label: "pro" },
        asks(` ("pro")`),
      ]);
    }),
  );

  it.effect("says it cannot tell the account when the others cannot be read or miss it", () =>
    Effect.gen(function* () {
      for (const known of [null, [], [account("ca_2")]]) {
        assert.deepStrictEqual(yield* shown(account("ca_1"), known), [
          { label: null, unsure: true },
          asks(" (Yunoo cannot tell which account)"),
        ]);
        assert.deepStrictEqual(yield* shown(account("ca_1", "pro"), known), [
          { label: "pro", unsure: true },
          asks(` ("pro", Yunoo cannot tell which account)`),
        ]);
      }
    }),
  );
});
