import { describe, expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { render } from "../../../test/render";

describe("GrainField", () => {
  it("keeps one background on the gradient root when no canvas is available", async () => {
    vi.resetModules();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const { GrainField } = await import("./GrainField");
    await using _screen = await render(<GrainField />);
    const root = document.querySelector<HTMLElement>("div[aria-hidden]")!;
    expect(root.style.backgroundSize).toBe("");
    expect(root.classList.contains("surface-grain")).toBe(false);
    expect(root.querySelector(".surface-grain")).not.toBeNull();
    vi.restoreAllMocks();
  });
});
