import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vite-plus/test";

import { isAppSymbolName, SymbolView } from "./AppSymbol";

vi.mock("react-native-svg", () => import("../testing/drawingStubs"));
vi.mock("react-native", () => ({
  StyleSheet: { flatten: (style: object | undefined) => style },
  View: (props: { children?: React.ReactNode }) => <div data-wrapper>{props.children}</div>,
}));
vi.mock("uniwind", () => ({ withUniwind: <T,>(component: T) => component }));

describe("SymbolView", () => {
  it("fills the symbols that show a state that is on", () => {
    expect(renderToStaticMarkup(<SymbolView name="star" tintColor="red" />)).toContain(
      'fill="none"',
    );
    expect(renderToStaticMarkup(<SymbolView name="star.fill" tintColor="red" />)).toContain(
      'fill="red"',
    );
  });

  it("turns a wrapper, not the drawing, which would leave its box", () => {
    const turned = <SymbolView name="chevron.right" style={{ transform: [{ rotate: "90deg" }] }} />;
    expect(renderToStaticMarkup(turned)).toContain("data-wrapper");
    expect(renderToStaticMarkup(<SymbolView name="chevron.right" />)).not.toContain("data-wrapper");
  });

  it("knows its own names only", () => {
    expect(isAppSymbolName("trash")).toBe(true);
    expect(isAppSymbolName("hand.raised")).toBe(false);
    expect(isAppSymbolName("constructor")).toBe(false);
  });
});
