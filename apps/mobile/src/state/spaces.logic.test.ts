import { createSpaceRepairer, type SpaceRepair } from "@yunoo/client-runtime/state/shared-spaces";
import { EnvironmentId, SpaceId, type SpaceList } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { liveSpaces, spacesToKeep } from "./spaces.logic";

const laptop = EnvironmentId.make("laptop");
const studio = EnvironmentId.make("studio");
const at = "2026-01-01T00:00:00.000Z";

const list = (name: string): SpaceList => ({
  spaces: [
    {
      id: SpaceId.make("default"),
      name,
      color: "#c8643c",
      icon: null,
      isDefault: true,
      createdAt: at,
      updatedAt: at,
    },
  ],
  bots: [],
});
const machine = (environmentId: EnvironmentId, sent: SpaceList | null, unsupported = false) => ({
  environmentId,
  list: sent,
  unsupported,
});

describe("spacesToKeep", () => {
  it("keeps what a machine sent, and what was kept of one that has not answered", () => {
    expect(
      spacesToKeep([machine(laptop, list("Pottery")), machine(studio, null)], {
        [laptop]: list("Before"),
        [studio]: list("Studio"),
      }),
    ).toEqual({ [laptop]: list("Pottery"), [studio]: list("Studio") });
  });

  it("drops a removed machine, and one whose server has no spaces", () => {
    expect(
      spacesToKeep([machine(laptop, null, true)], {
        [laptop]: list("Pottery"),
        [studio]: list("Studio"),
      }),
    ).toEqual({});
  });

  it("writes nothing when nothing changed", () => {
    expect(
      spacesToKeep([machine(laptop, list("Pottery")), machine(studio, null)], {
        [laptop]: list("Pottery"),
      }),
    ).toBeNull();
  });
});

describe("liveSpaces", () => {
  const shared = (name: string, updatedAt: string): SpaceList => ({
    spaces: [
      {
        id: SpaceId.make("books"),
        name,
        color: "#c8643c",
        icon: null,
        isDefault: false,
        createdAt: at,
        updatedAt,
      },
    ],
    bots: [],
  });

  it("brings a machine up to date once it is back, never from what it last sent", () => {
    const repairs: Array<SpaceRepair> = [];
    const repair = createSpaceRepairer(async (change) => {
      repairs.push(change);
      return true;
    });
    const lists = (isStudioConnected: boolean) =>
      liveSpaces([
        {
          ...machine(laptop, shared("Novels", "2026-01-02T00:00:00.000Z")),
          label: "Laptop",
          connected: true,
          away: false,
        },
        {
          ...machine(studio, shared("Books", at)),
          label: "Studio",
          connected: isStudioConnected,
          away: !isStudioConnected,
        },
      ]);
    repair(lists(false), () => true);
    expect(repairs).toEqual([]);
    repair(lists(true), () => true);
    expect(repairs).toMatchObject([
      { kind: "update", environmentId: studio, input: { name: "Novels" } },
    ]);
  });
});
