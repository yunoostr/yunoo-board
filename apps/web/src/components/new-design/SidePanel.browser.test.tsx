import "~/index.css";

import { EnvironmentId, ThreadId } from "@yunoo/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { selectThreadRightPanelState, useRightPanelStore } from "~/rightPanelStore";
import { render } from "../../../test/render";
import { RightPanelTabs, type RightPanelTabsProps } from "../RightPanelTabs";
import { AppFrameContext } from "./appFrameSlots";
import { DeviceViewTools } from "./DeviceViewTools";
import { TerminalTabs } from "./TerminalTabs";

const frame = {
  topRow: null,
  tools: null,
  coverRow: null,
  page: null,
  list: null,
  setListTitle: () => {},
};
const noop = () => {};

function SidePanel(props: Partial<RightPanelTabsProps>) {
  return (
    <AppFrameContext value={frame}>
      <RightPanelTabs
        mode="inline"
        keybindings={[]}
        getShortcutContext={() => ({
          terminalFocus: false,
          terminalOpen: false,
          previewFocus: false,
          previewOpen: false,
          isWeb: true,
          isDesktop: false,
        })}
        surfaces={[{ id: "diff", kind: "diff" }]}
        environmentId={EnvironmentId.make("workshop")}
        activeSurfaceId={null}
        pendingSurfaceIds={new Set()}
        previewSessions={{}}
        desktopByTabId={{}}
        terminalLabelsById={new Map()}
        onActivate={noop}
        onCloseSurface={noop}
        onCloseSelectedSurfaces={noop}
        onCloseOtherSurfaces={noop}
        onCloseSurfacesToRight={noop}
        onCloseAllSurfaces={noop}
        onCopyFilePath={noop}
        onAddBrowser={noop}
        onAddBrowserInProfile={noop}
        onAddTerminal={noop}
        onAddDiff={noop}
        onAddFiles={noop}
        onAddPullRequest={noop}
        onAddPullRequests={noop}
        onAddDevice={noop}
        browserAvailable
        terminalAvailable
        diffAvailable
        filesAvailable
        pullRequestAvailable
        pullRequestsAvailable
        deviceAvailable
        {...props}
      >
        <p>The view</p>
      </RightPanelTabs>
    </AppFrameContext>
  );
}

it("keeps the thread's details as the panel's first tab, beside the open views", async () => {
  const onShow = vi.fn();
  const onCloseSurface = vi.fn();
  const details = { content: <p>What this thread changed</p>, onShow };
  await using screen = await render(<SidePanel details={details} />);
  const tab = page.getByRole("button", { name: "Details" });
  await expect.element(tab).toHaveAttribute("aria-pressed", "true");
  await expect.element(page.getByText("What this thread changed")).toBeVisible();

  await screen.rerender(
    <SidePanel details={details} activeSurfaceId="diff" onCloseSurface={onCloseSurface} />,
  );
  await expect.element(tab).toHaveAttribute("aria-pressed", "false");
  await expect.element(page.getByText("The view")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "Changes", exact: true })).toBeVisible();
  await tab.click();
  expect(onShow).toHaveBeenCalledOnce();
  await page.getByRole("button", { name: "Close Changes" }).click();
  expect(onCloseSurface).toHaveBeenCalledOnce();
});

it("offers Design only while its setting is on", async () => {
  await using screen = await render(<SidePanel />);
  const add = page.getByRole("button", { name: "Add panel surface" });
  await add.click();
  await expect.element(page.getByRole("menuitem", { name: "Files" })).toBeVisible();
  await expect.element(page.getByRole("menuitem", { name: "Design" })).not.toBeInTheDocument();
  await screen.rerender(<SidePanel onAddDesign={noop} />);
  await expect.element(page.getByRole("menuitem", { name: "Design" })).toBeVisible();
});

it("names a view the same on its tab and in the menu that opens it", async () => {
  await using _screen = await render(
    <SidePanel
      surfaces={[{ id: "pull-requests", kind: "pull-requests" }]}
      activeSurfaceId="pull-requests"
    />,
  );
  await expect
    .element(page.getByRole("button", { name: "Linked items", exact: true }))
    .toBeVisible();
  await page.getByRole("button", { name: "Add panel surface" }).click();
  await expect.element(page.getByRole("menuitem", { name: "Changes" })).toBeVisible();
  await expect.element(page.getByRole("menuitem", { name: "Diff" })).not.toBeInTheDocument();
});

it("keeps an open device's float and power actions on its row", async () => {
  const calls = { float: vi.fn(), powerOff: vi.fn() };
  await using _screen = await render(
    <DeviceViewTools
      device={{
        hostId: "local",
        id: "phone",
        platform: "ios",
        name: "Workshop phone",
        version: "iOS 19",
        booted: true,
        physical: false,
      }}
      hostKind="local"
      onFloat={calls.float}
      onPowerOff={calls.powerOff}
    />,
  );
  await expect.element(page.getByText("Workshop phone")).toBeVisible();
  await page.getByRole("button", { name: "Float device over chat" }).click();
  await page.getByRole("button", { name: "Power off device" }).click();
  expect(calls.float).toHaveBeenCalledOnce();
  expect(calls.powerOff).toHaveBeenCalledOnce();
});

it("goes back to the details without losing the open tabs", () => {
  const ref = { environmentId: EnvironmentId.make("workshop"), threadId: ThreadId.make("glaze") };
  const store = useRightPanelStore.getState();
  store.open(ref, "diff");
  store.open(ref, "files");
  const read = () => selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, ref);
  const { surfaces } = read();
  store.showDetails(ref);
  expect(read()).toMatchObject({ isOpen: true, activeSurfaceId: null, surfaces });
  store.close(ref);
  store.showDetails(ref);
  expect(read()).toMatchObject({ isOpen: true, activeSurfaceId: null, surfaces });
});

it("gives each terminal a tab and hides the panel without closing one", async () => {
  const calls = { select: vi.fn(), close: vi.fn(), hide: vi.fn() };
  await using _screen = await render(
    <TerminalTabs
      groups={[
        { id: "group-1", terminalIds: ["term-1"] },
        { id: "group-2", terminalIds: ["term-2", "term-3"] },
      ]}
      activeTerminalId="term-1"
      labelById={
        new Map([
          ["term-1", "Kiln"],
          ["term-2", "Glaze"],
          ["term-3", "Shop"],
        ])
      }
      canOperate
      canSplit
      labels={{ new: "New", split: "Split", splitVertical: "Split down", close: "Close it" }}
      onSelect={calls.select}
      onClose={calls.close}
      onNew={noop}
      onSplit={noop}
      onSplitVertical={noop}
      onHide={calls.hide}
    />,
  );
  await expect
    .element(page.getByRole("button", { name: "Kiln", exact: true }))
    .toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Shop", exact: true }).click();
  expect(calls.select).toHaveBeenCalledExactlyOnceWith("term-3");
  await page.getByRole("button", { name: "Hide the terminal" }).click();
  expect(calls.hide).toHaveBeenCalledOnce();
  expect(calls.close).not.toHaveBeenCalled();
});
