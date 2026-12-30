import { EnvironmentId, SpaceId, type SpaceList } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { spacesToKeep } from "./spaces.logic";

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
