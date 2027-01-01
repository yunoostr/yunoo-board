import * as NodeFS from "node:fs";

import { ICON_STROKE_WIDTH } from "@yunoo/client-runtime/icon-drawing";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";

import * as webIcons from "../../../web/src/icons";
import * as icons from "./index";

vi.mock("react-native-svg", () => import("../components/testing/drawingStubs"));

// The web app draws these from its table of project icons, or not at all.
const ONLY_HERE = [
  "AArrowDownIcon",
  "AArrowUpIcon",
  "BellIcon",
  "CarIcon",
  "KeyboardHideIcon",
  "ListFilterActiveIcon",
  "MacMiniIcon",
  "MacStudioIcon",
  "NetworkIcon",
  "ShareIcon",
  "TextCursorIcon",
  "VaultIcon",
  "WifiIcon",
];

describe("icons", () => {
  it("draw what the web app draws under the same name", () => {
    const web = new Map(Object.entries(webIcons));
    const shared = Object.entries(icons).filter(([name]) => !ONLY_HERE.includes(name));
    const different = shared.filter(([name, { drawing }]) => {
      const twin = web.get(name);
      return (
        !twin || !("drawing" in twin) || JSON.stringify(twin.drawing) !== JSON.stringify(drawing)
      );
    });
    expect(shared.length).toBeGreaterThan(150);
    expect(different.map(([name]) => name)).toEqual([]);
    expect(ONLY_HERE.filter((name) => web.has(name))).toEqual([]);
  });

  it("follow the size, color and stroke they are given", () => {
    const markup = (props: icons.IconProps) =>
      renderToStaticMarkup(createElement(icons.PlayIcon, props));
    expect(markup({ size: 18, color: "#123456" })).toMatch(/width="18".*stroke="#123456"/);
    expect(markup({ color: "#123456" })).toContain('fill="none"');
    expect(markup({ color: "#123456" })).toContain(`stroke-width="${ICON_STROKE_WIDTH}"`);
    expect(markup({ color: "#123456", filled: true })).toContain('fill="#123456"');
  });

  it("load one drawing each, never the whole family", () => {
    const source = NodeFS.readFileSync(new URL("./index.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/from "@hugeicons\/[\w-]+"/);
  });
});
