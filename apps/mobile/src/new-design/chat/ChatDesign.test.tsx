import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const THEME = vi.hoisted(() => ({ "--color-card": "current" }));
const given = vi.hoisted(() => ({ variables: null as object | null }));
vi.mock("../../features/settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({
    themeId: "yunoo",
    themeAppearance: "dark",
    themeVariables: THEME,
  }),
  AppearanceThemeVariables: (props: { variables: object; children?: ReactNode }) => {
    given.variables = props.variables;
    return props.children;
  },
}));
vi.mock("../colors", () => ({ getNewDesignColors: () => ({ "--color-nd-bubble": "new" }) }));

import { NewFrameContext } from "../frame/new-frame-context";
import { ChatDesign } from "./ChatDesign";
import { useChatDesign } from "./chatContext";

function Conversation() {
  return (
    <>
      <output>{useChatDesign() === null ? "current" : "new"}</output>
      <input />
    </>
  );
}

// regression: tablets and unfolded phones drew the new conversation in the current navigation
it("follows the navigation around it, and keeps what is written when a phone unfolds", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  const show = (newFrame: boolean) =>
    act(async () =>
      root.render(
        <NewFrameContext value={newFrame}>
          <ChatDesign>
            <Conversation />
          </ChatDesign>
        </NewFrameContext>,
      ),
    );
  const design = () => container.querySelector("output")!.textContent;
  try {
    await show(true);
    expect(design()).toBe("new");
    expect(given.variables).toMatchObject({ "--color-card": "new" });
    const field = container.querySelector("input")!;
    field.value = "Glaze ten bowls";

    await show(false);
    expect(design()).toBe("current");
    expect(given.variables).toBe(THEME);
    expect(container.querySelector("input")).toBe(field);
    expect(field.value).toBe("Glaze ten bowls");

    await show(true);
    expect(design()).toBe("new");
    expect(container.querySelector("input")).toBe(field);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
