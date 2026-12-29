import { EnvironmentId, type AppTroubles, type LostApp } from "@yunoo/contracts";
import { expect, it } from "vite-plus/test";

import { readAppTroubles } from "./appTroubles.ts";

const [mac, vps, away] = ["mac", "vps", "away"].map((id) => EnvironmentId.make(id)) as [
  EnvironmentId,
  EnvironmentId,
  EnvironmentId,
];
const lost: LostApp = {
  id: "ca_1",
  app: "gmail",
  name: "Gmail",
  status: "expired",
  seenAt: "2026-12-21T09:00:00.000Z",
  bots: [],
};
const pause: AppTroubles["pause"] = {
  at: "2026-12-22T09:00:00.000Z",
  seen: false,
  apps: [{ slug: "gmail", name: "Gmail" }],
};
const read = (troubles: AppTroubles | null, hasFailed = false) =>
  readAppTroubles([{ environmentId: mac, troubles, hasFailed }]);

it("lists each lost connection and the used-up plan once, with the server that says so", () => {
  const { entries, loading } = readAppTroubles([
    { environmentId: mac, troubles: { lost: [lost], pause }, hasFailed: false },
    { environmentId: vps, troubles: null, hasFailed: false },
    { environmentId: away, troubles: null, hasFailed: true },
  ]);
  expect(
    entries.map(({ environmentId, item }) => [environmentId, item.id, item.createdAt]),
  ).toEqual([
    [mac, "app-lost:ca_1", lost.seenAt],
    [mac, "apps-pause:2026-12-22T09:00:00.000Z", "2026-12-22T09:00:00.000Z"],
  ]);
  // One that could not say it keeps no one waiting.
  expect(loading).toEqual([vps]);
});

it("leaves out a pause put away, or with nothing to stop, but never a lost connection", () => {
  const ids = (troubles: AppTroubles) => read(troubles).entries.map(({ item }) => item.id);
  expect(ids({ lost: [lost], pause: { ...pause, seen: true } })).toEqual(["app-lost:ca_1"]);
  expect(ids({ lost: [], pause: { ...pause, apps: [] } })).toEqual([]);
  expect(ids({ lost: [], pause: null })).toEqual([]);
});
