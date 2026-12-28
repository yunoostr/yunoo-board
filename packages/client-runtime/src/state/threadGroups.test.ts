import { EnvironmentId, ThreadId } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { v2ThreadShell } from "./orchestrationV2TestFixtures.ts";
import { joinableThreadGroups, listedThreadGroups, threadGroupNamed } from "./threadList.ts";
import { presentThreadShell } from "./models.ts";

const environmentId = EnvironmentId.make("environment-1");
const site = { id: "site", name: "Site" };
const pay = { id: "pay", name: "Payment" };
const old = { id: "old", name: "Old" };
const thread = (id: string, group: typeof site | null, archived = false) => ({
  ...presentThreadShell(environmentId, { ...v2ThreadShell, id: ThreadId.make(id) }),
  group,
  archivedAt: archived ? "2026-12-19T09:00:00.000Z" : null,
});

describe("thread groups a menu offers", () => {
  it("lists each group of the listed threads once, by name", () => {
    expect(
      listedThreadGroups([
        thread("a", site),
        thread("b", pay),
        thread("c", site),
        thread("d", null),
        thread("e", old, true),
      ]),
    ).toEqual([pay, site]);
  });

  it("leaves out the group that already holds every thread", () => {
    expect(joinableThreadGroups([thread("a", site)], [pay, site])).toEqual([pay]);
    expect(joinableThreadGroups([thread("a", site), thread("b", null)], [pay, site])).toEqual([
      pay,
      site,
    ]);
  });

  it("finds the group a typed name already names", () => {
    expect(threadGroupNamed([pay, site], " payment ")).toBe(pay);
    expect(threadGroupNamed([pay, site], "Pay")).toBeUndefined();
  });
});
