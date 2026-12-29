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
  expect(
    read([], [["linear", { state: "unchecked", accounts: 1, bots: "all", lost: [] }]]),
  ).toEqual([["linear", null, "write", "unchecked"]]);
});

it("numbers accounts of the same name from the oldest, in whatever order they come", () => {
  const right = (access: "read" | "write") => ({ bots: [{ id: lea, access }] });
  const newestFirst = [
    account("a1", "gmail", { connectedAt: "2026-12-20T09:00:00.000Z", ...right("read") }),
    account("a2", "gmail", {
      label: "team@example.com",
      connectedAt: "2026-12-12T09:00:00.000Z",
      ...right("write"),
    }),
    account("a3", "gmail", {
      label: "lea@example.com",
      connectedAt: "2026-12-08T09:00:00.000Z",
      ...right("read"),
    }),
    account("a4", "gmail", { label: "team@example.com", ...right("read") }),
  ];
  expect(read(newestFirst, [])).toEqual([
    ["a4", { label: "team@example.com", number: 1 }, "read", null],
    ["a3", { label: "lea@example.com" }, "read", null],
    ["a2", { label: "team@example.com", number: 3 }, "write", null],
    ["a1", { label: null, number: 4 }, "read", null],
  ]);
});
