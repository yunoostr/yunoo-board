import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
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

  it("draws the transgender symbol with its own shapes, not the male one", () => {
    const shapes = (name: string) =>
      renderToStaticMarkup(createElement(projectIconByName(name) ?? "svg")).replace(
        /^<svg[^>]*>/u,
        "",
      );
    expect(shapes("transgender")).toContain("<circle");
    expect(shapes("transgender")).not.toBe(shapes("mars"));
  });

  it("knows no icon by the name of an object's own property", () => {
    expect(projectIconByName("not-an-icon")).toBeUndefined();
    expect(projectIconByName("constructor")).toBeUndefined();
  });
});
