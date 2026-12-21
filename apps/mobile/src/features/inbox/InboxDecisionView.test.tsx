import type { ReactNode } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

vi.mock("gt-react-native", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react-native")>();
  const sourceGT = await gt.getGT();
  return { ...gt, useGT: () => sourceGT };
});
vi.mock("react-native", () => ({
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Pressable: (props: {
    children: ReactNode;
    accessibilityRole: string;
    accessibilityLabel: string;
  }) => (
    <div data-role={props.accessibilityRole} data-label={props.accessibilityLabel}>
      {props.children}
    </div>
  ),
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  AppTextInput: () => null,
}));
vi.mock("../../native/SelectableMarkdownText", () => ({
  SelectableMarkdownText: (props: { markdown: string; textStyle: string }) => (
    <p data-style={props.textStyle}>{props.markdown}</p>
  ),
}));
vi.mock("../files/FileMarkdownPreview", () => ({
  useMarkdownPreviewStyles: () => ({ nativeTextStyle: "body", contextTextStyle: "context" }),
}));

import { type InboxDecisionQuestion, InboxDecisionView } from "./InboxDecisionView";

const question = (multiSelect: boolean): InboxDecisionQuestion => ({
  id: multiSelect ? "Which tickets do I start?" : "Do I send the report?",
  title: multiSelect ? "Which tickets do I start?" : "Do I send the report?",
  context: "Both tickets **wait**.",
  multiSelect,
  options: [{ label: "COU-876", description: "", recommended: false, selected: false }],
  onSelect: () => undefined,
});

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  container = document.createElement("div");
  root = createRoot(container);
});
afterEach(() => act(() => root.unmount()));

it("shows the context small and muted, and each option as a radio or a checkbox", async () => {
  await act(() =>
    root.render(
      <InboxDecisionView
        layout="stack"
        question="Which tickets do I start?"
        questions={[question(true), question(false)]}
        context="COU-875 is merged."
        onOpenLink={() => undefined}
        primary={null}
        disabled={false}
        notice={null}
        error={null}
      />,
    ),
  );
  const styles = Array.from(container.querySelectorAll("p"), (p) => [
    p.textContent,
    p.dataset.style,
  ]);
  expect(styles).toEqual([
    ["COU-875 is merged.", "context"],
    ["Both tickets **wait**.", "context"],
    ["Both tickets **wait**.", "context"],
  ]);
  expect(
    Array.from(container.querySelectorAll("[data-label='COU-876']"), (el) =>
      el.getAttribute("data-role"),
    ),
  ).toEqual(["checkbox", "radio"]);
});
