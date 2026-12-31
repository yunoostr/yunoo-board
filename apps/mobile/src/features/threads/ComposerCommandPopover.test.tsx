import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

interface BoxProps {
  readonly children?: ReactNode;
  readonly accessibilityRole?: string;
}
interface PressProps extends BoxProps {
  readonly accessibilityLabel?: string;
  readonly onPressIn?: () => void;
  readonly onPress?: () => void;
}
const Box = vi.hoisted(() => (props: BoxProps) => <div>{props.children}</div>);
vi.mock("react-native", () => ({
  StyleSheet: { hairlineWidth: 1 },
  useWindowDimensions: () => ({ height: 800, fontScale: 1 }),
  View: Box,
  ScrollView: Box,
  Pressable: (props: PressProps) => (
    <button
      aria-label={props.accessibilityLabel}
      onMouseDown={props.onPressIn}
      onClick={props.onPress}
    >
      {props.children}
    </button>
  ),
}));
vi.mock("gt-react-native", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react-native")>();
  return { ...gt, useMessages: () => gt.mFallback };
});
vi.mock("../../i18n/messages", async () => ({ m: (await import("gt-react-native")).mFallback }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: (props: BoxProps) =>
    props.accessibilityRole === "header" ? <h2>{props.children}</h2> : <p>{props.children}</p>,
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/GlassSurface", () => ({ GlassSurface: Box }));
vi.mock("../../components/PierreEntryIcon", () => ({ PierreEntryIcon: () => null }));
vi.mock("../../components/ProviderIcon", () => ({ ProviderIcon: () => null }));
vi.mock("../../components/EnvironmentMachineSymbol", () => ({ ENVIRONMENT_MACHINE_SYMBOLS: {} }));
vi.mock("../links/LinearMarks", () => ({ LinearLogo: () => null, LinearStatusMark: () => null }));

import { ComposerCommandPopover, type ComposerCommandItem } from "./ComposerCommandPopover";

const ISSUE: ComposerCommandItem = {
  id: "issue",
  type: "linear-issue",
  issue: {
    identifier: "ENG-12",
    title: "Prepare the oven",
    url: "https://linear.app/acme/issue/ENG-12",
    status: { name: "In progress", type: "started", color: "#f2c94c" },
  },
  label: "ENG-12",
  description: "Prepare the oven",
};
const PULL: ComposerCommandItem = {
  id: "pull",
  type: "pull-request",
  pullRequest: {
    number: 45,
    title: "Oven hours",
    url: "https://github.com/acme/kiln/pull/45",
    headBranch: "a",
    baseBranch: "main",
    state: "merged",
    isDraft: false,
  },
  label: "#45",
  description: "Oven hours",
};

let root: Root;
let host: HTMLElement;
const chosen = vi.fn();
const show = (
  items: ReadonlyArray<ComposerCommandItem>,
  linear: Partial<{ readingAt: "start" | "end" | null; hasJustLanded: boolean }> = {},
) =>
  act(async () =>
    root.render(
      <ComposerCommandPopover
        items={items}
        triggerKind="pull-request"
        isLoading={false}
        linear={{ readingAt: null, hasJustLanded: false, ...linear }}
        onSelect={chosen}
      />,
    ),
  );
const row = (label: string) => host.querySelector<HTMLElement>(`[aria-label="${label}"]`)!;
const PULL_ROW = "#45, Oven hours, Merged";

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  chosen.mockReset();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

it("names each group, and says a row's number, title and state", async () => {
  await show([ISSUE, PULL]);
  expect([...host.querySelectorAll("h2")].map((heading) => heading.textContent)).toEqual([
    "Linear issues",
    "Pull requests",
  ]);
  await act(async () => row("ENG-12, Prepare the oven, In progress").click());
  expect(chosen).toHaveBeenCalledExactlyOnceWith(ISSUE);
  expect(row(PULL_ROW)).not.toBeNull();
});

it("says the issues are being read, in their place", async () => {
  await show([PULL], { readingAt: "start" });
  expect(host.textContent).toMatch(/^Loading Linear issues.*Oven hours$/);
  await show([PULL], { readingAt: "end" });
  expect(host.textContent).toMatch(/Oven hours.*Loading Linear issues$/);
  await show([], { readingAt: "start" });
  expect(host.textContent).toBe("Loading Linear issues");
});

it("chooses the row the finger was on when late issues move the list, and no row it fell on", async () => {
  const press = (type: "mousedown" | "click") =>
    act(async () => row(PULL_ROW).dispatchEvent(new MouseEvent(type, { bubbles: true })));
  await show([PULL], { readingAt: "start" });
  await press("mousedown");
  await show([ISSUE, PULL], { hasJustLanded: true });
  await press("click");
  expect(chosen).toHaveBeenCalledExactlyOnceWith(PULL);

  chosen.mockReset();
  await press("mousedown");
  await press("click");
  expect(chosen).not.toHaveBeenCalled();

  await show([ISSUE, PULL]);
  await press("mousedown");
  await press("click");
  expect(chosen).toHaveBeenCalledExactlyOnceWith(PULL);
});
