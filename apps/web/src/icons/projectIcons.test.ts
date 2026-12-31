import { describe, expect, it } from "vite-plus/test";

import { filterProjectIconNames } from "../projectIconOptions";
import { projectIconByName, projectIconNames } from "./projectIcons";

describe("projectIconByName", () => {
  it("draws every icon the picker offers", () => {
    expect(projectIconNames.length).toBeGreaterThan(1_600);
    expect(projectIconNames.filter((name) => !projectIconByName(name)?.name)).toEqual([]);
    expect(filterProjectIconNames("").filter((name) => !projectIconByName(name))).toEqual([]);
  });

  it("draws names saved before, whatever their age or the way their digits split", () => {
    const saved = [
      "message-square-dashed",
      "code-2",
      "code2",
      "alert-circle",
      "grid-2x-2",
      "rocket-icon",
    ];
    expect(saved.filter((name) => !projectIconByName(name))).toEqual([]);
    expect(projectIconByName("alert-circle")).toBe(projectIconByName("circle-alert"));
  });

  it("knows no icon by the name of an object's own property", () => {
    expect(projectIconByName("not-an-icon")).toBeUndefined();
    expect(projectIconByName("constructor")).toBeUndefined();
  });
});
