import { describe, expect, it, vi } from "vite-plus/test";

import { frameHeaderModel } from "./header-options";

vi.mock("react-native", () => ({}));
vi.mock("react-native-svg", () => import("../../components/testing/drawingStubs"));
vi.mock("uniwind", () => ({ withUniwind: () => null }));

const page = { name: "Thread", canGoBack: true };

describe("frameHeaderModel", () => {
  it("draws nothing for a page without a header", () => {
    expect(frameHeaderModel({ headerShown: false }, page)).toBeNull();
  });

  it("goes back from a page over another, and not from the first one", () => {
    expect(frameHeaderModel({ title: "Glaze" }, page)).toMatchObject({
      title: "Glaze",
      back: "default",
    });
    expect(frameHeaderModel({}, { ...page, canGoBack: false })?.back).toBeNull();
    expect(frameHeaderModel({ headerBackVisible: false }, page)?.back).toBeNull();
  });

  it("can leave Settings, whose list is a tab without Back in the current design", () => {
    const options = { headerBackVisible: false };
    expect(frameHeaderModel(options, { ...page, name: "Settings" })?.back).toBe("default");
  });

  it("uses the back button of a page that guards a draft, so it can refuse", () => {
    const onPress = vi.fn();
    const model = frameHeaderModel(
      {
        headerBackVisible: false,
        unstable_headerLeftItems: () => [
          {
            type: "button",
            label: "Back",
            icon: { type: "sfSymbol", name: "chevron.left" },
            onPress,
          },
        ],
      },
      page,
    );
    expect(model?.back).toEqual({ label: "Back", onPress });
    expect(model?.leading).toEqual([]);
  });

  it("carries a page's buttons, menus and toolbar over with what they do", () => {
    const archive = vi.fn();
    const model = frameHeaderModel(
      {
        unstable_headerRightItems: () => [
          {
            type: "menu",
            label: "More",
            icon: { type: "sfSymbol", name: "ellipsis" },
            menu: {
              items: [
                {
                  type: "submenu",
                  label: "Thread",
                  items: [{ type: "action", label: "Archive", state: "on", onPress: archive }],
                },
              ],
            },
          },
        ],
        unstable_headerToolbarItems: () => [
          { type: "button", label: "Merge", variant: "prominent", onPress: () => {} },
        ],
      },
      page,
    );
    expect(model?.items).toMatchObject([
      {
        kind: "menu",
        label: "More",
        items: [
          { title: "Thread", items: [{ title: "Archive", selected: true, onPress: archive }] },
        ],
      },
    ]);
    expect(model?.toolbar).toMatchObject([{ kind: "button", label: "Merge", prominent: true }]);
  });
});
