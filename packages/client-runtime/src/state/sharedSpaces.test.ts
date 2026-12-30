import { EnvironmentId, SpaceId } from "@yunoo/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { createSpaceRepairer, type LiveSpaces, type SpaceRepair } from "./sharedSpaces.ts";

const at = (day: number) => `2026-12-${day}T00:00:00.000Z`;
const server = (name: string, day: number): LiveSpaces => ({
  environmentId: EnvironmentId.make(name),
  serverName: name,
  list: {
    spaces: [
      {
        id: SpaceId.make("shop"),
        name: `Shop of the ${day}`,
        color: "#c8643c",
        icon: null,
        isDefault: false,
        createdAt: at(10),
        updatedAt: at(day),
      },
    ],
    bots: [],
  },
});

describe("createSpaceRepairer", () => {
  it("asks once for a repair, and again only when it failed and a server sends something", async () => {
    let isMade = false;
    const run = vi.fn((_repair: SpaceRepair) => Promise.resolve(isMade));
    const repair = createSpaceRepairer(run);
    const servers = [server("mac", 20), server("vps", 11)];
    repair(servers, () => true);
    repair(servers, () => true);
    expect(run).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    isMade = true;
    repair(servers, () => true);
    expect(run).toHaveBeenCalledTimes(2);
    await Promise.resolve();
    repair(servers, () => true);
    expect(run).toHaveBeenCalledTimes(2);
  });
});
