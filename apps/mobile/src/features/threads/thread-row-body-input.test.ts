import { describe, expect, it, vi } from "vite-plus/test";

import { threadRowBodyInput } from "./thread-row-body-input";

const base = {
  accessibilityLabel: "Fix the build",
  selectionHint: "Selects this thread.",
  swipeHint: "Swipe left for more.",
  multiSelected: false,
  selected: false,
  accessibilityActions: [
    { name: "openPullRequests", label: "Open pull request #12" },
    { name: "dismissWoke", label: "Dismiss Woke notification" },
  ],
  onAccessibilityAction: vi.fn(),
  onPress: vi.fn(),
};

describe("threadRowBodyInput", () => {
  it("hands the face the row's actions, so a screen reader reaches what has no badge", () => {
    const input = threadRowBodyInput({ ...base, selectionMode: false });
    expect(input.accessibilityActions).toEqual(base.accessibilityActions);
    expect(input.onAccessibilityAction).toBe(base.onAccessibilityAction);
    expect(input.accessibilityHint).toBe("Swipe left for more.");
    expect(input.selection).toBeNull();
  });

  it("announces the open thread as selected", () => {
    expect(threadRowBodyInput({ ...base, selectionMode: false, selected: true })).toMatchObject({
      accessibilityState: { selected: true },
    });
    expect(threadRowBodyInput({ ...base, selectionMode: false })).toMatchObject({
      accessibilityState: { selected: false },
    });
  });

  it("drops the actions and announces the checkbox while threads are selected", () => {
    const input = threadRowBodyInput({ ...base, selectionMode: true, multiSelected: true });
    expect(input.accessibilityActions).toBeUndefined();
    expect(input.onAccessibilityAction).toBeUndefined();
    expect(input.accessibilityState).toEqual({ checked: true });
    expect(input.selection).toEqual({ checked: true });
    expect(input.accessibilityHint).toBe("Selects this thread.");
  });
});
