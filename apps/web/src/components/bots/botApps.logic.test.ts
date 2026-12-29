import type { AppAccount, BotId } from "@yunoo/contracts";
import { expect, it } from "vite-plus/test";

import { atelierApps, type AppConnection } from "../atelier/apps/atelierApps.logic";
import type { YunooApp } from "../atelier/apps/knownApps";
import { botApps } from "./botApps.logic";

const lea = "lea" as BotId;
const hugo = "hugo" as BotId;
const account = (id: string, app: string, more: Partial<AppAccount> = {}): AppAccount => ({
  id,
  app,
  status: "connected",
  label: null,
  connectedAt: "2026-12-04T09:00:00.000Z",
  bots: [],
  ...more,
});
const read = (
  accounts: ReadonlyArray<AppAccount>,
  yunoo: ReadonlyArray<[YunooApp, AppConnection]>,
) =>
  botApps(
    {
      own: atelierApps({ catalog: [], accounts, yunoo: new Map(yunoo), known: new Map() }).own,
      accounts,
    },
    lea,
  ).map((entry) => [entry.key, entry.account, entry.access, entry.blocked]);

it("gives the level of each account the bot has, and names it only among several", () => {
  expect(
    read(
      [
        account("a1", "gmail", { label: "Work", bots: [{ id: hugo, access: "write" }] }),
        account("a2", "gmail", { bots: [{ id: lea, access: "read" }] }),
        account("a3", "slack", { label: "Studio", bots: [{ id: lea, access: "write" }] }),
        account("a4", "notion", { bots: [{ id: hugo, access: "read" }] }),
      ],
      [],
    ),
  ).toEqual([
    ["a2", { label: null, number: 2 }, "read", null],
    ["a3", null, "write", null],
  ]);
});

it("says why a right gives nothing now", () => {
  expect(
    read(
      [
        account("a1", "gmail", { status: "expired", bots: [{ id: lea, access: "read" }] }),
        account("a2", "slack", { status: "stopped", bots: [{ id: lea, access: "write" }] }),
        account("a3", "notion", { bots: [{ id: lea, access: "read", waiting: true }] }),
      ],
      [],
    ).map(([key, , , blocked]) => [key, blocked]),
  ).toEqual(
    expect.arrayContaining([
      ["a1", "expired"],
      ["a2", "stopped"],
      ["a3", "waiting"],
    ]),
  );
});

it("counts what Yunoo connects itself, which every bot has", () => {
  expect(read([], [["linear", { state: "unchecked", accounts: 1, bots: "all" }]])).toEqual([
    ["linear", null, "write", "unchecked"],
  ]);
});
