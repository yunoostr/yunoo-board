import { EnvironmentId, ThreadId } from "@yunoo/contracts";
import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";

const state = vi.hoisted(() => ({
  choose: vi.fn(),
  openPreview: vi.fn(),
  openExternal: vi.fn(async () => {}),
  canOpenInApp: true,
}));
vi.mock(import("../localApi"), async (original) => ({
  ...(await original()),
  readLocalApi: () => ({ contextMenu: { show: state.choose } }) as never,
}));
vi.mock(import("./browserLinkTarget"), async (original) => ({
  ...(await original()),
  canOpenLinksInApp: () => state.canOpenInApp,
}));
vi.mock(import("./openFileInPreview"), async (original) => ({
  ...(await original()),
  openUrlInPreview: state.openPreview as never,
}));
vi.mock(import("./useOpenInSystemBrowser"), async (original) => ({
  ...(await original()),
  useOpenInSystemBrowser: () => state.openExternal,
}));

import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import { LinkMenuArea } from "./LinkMenuArea";

const threadRef = scopeThreadRef(EnvironmentId.make("local"), ThreadId.make("thread"));
const ownMenu = vi.fn();

const renderArea = (options = { canOpenInApp: true }) => {
  state.choose.mockReset().mockResolvedValue(null);
  state.openPreview.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  state.openExternal.mockClear();
  ownMenu.mockClear();
  state.canOpenInApp = options.canOpenInApp;
  return render(
    <AppAtomRegistryProvider>
      <LinkMenuArea threadRef={threadRef}>
        <a href="https://example.com/docs">
          <b>Docs</b>
        </a>
        <button type="button" data-link-href="https://example.com/check">
          Check
        </button>
        <a href="/pull-requests">Inside Yunoo</a>
        <a
          href="https://example.com/own"
          onContextMenu={(event) => {
            event.preventDefault();
            ownMenu();
          }}
        >
          Own menu
        </a>
      </LinkMenuArea>
    </AppAtomRegistryProvider>,
  );
};
const labels = () => state.choose.mock.lastCall?.[0].map(({ label }: { label: string }) => label);

it("offers both browsers on a link and on a button that opens one", async () => {
  await using screen = await renderArea();
  state.choose.mockResolvedValue("open-external");
  await userEvent.click(screen.getByText("Docs"), { button: "right" });
  expect(labels()).toEqual(["Open in Yunoo", "Open in your default browser", "Copy Link"]);
  await vi.waitFor(() =>
    expect(state.openExternal).toHaveBeenCalledExactlyOnceWith("https://example.com/docs"),
  );
  expect(state.openPreview).not.toHaveBeenCalled();

  state.choose.mockResolvedValue("open-in-preview");
  await userEvent.click(screen.getByText("Check"), { button: "right" });
  await vi.waitFor(() =>
    expect(state.openPreview).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ threadRef, url: "https://example.com/check" }),
    ),
  );
  expect(state.openExternal).toHaveBeenCalledOnce();
});

it("leaves Yunoo's browser out where it is unavailable", async () => {
  await using screen = await renderArea({ canOpenInApp: false });
  await userEvent.click(screen.getByText("Docs"), { button: "right" });
  expect(labels()).toEqual(["Open in your default browser", "Copy Link"]);
});

it("leaves the app's own links and links with their own menu alone", async () => {
  await using screen = await renderArea();
  await userEvent.click(screen.getByText("Inside Yunoo"), { button: "right" });
  await userEvent.click(screen.getByText("Own menu"), { button: "right" });
  expect(ownMenu).toHaveBeenCalledOnce();
  expect(state.choose).not.toHaveBeenCalled();
});

it("keeps the usual menu on selected text, and only there", async () => {
  await using screen = await renderArea();
  const docs = screen.getByText("Docs").element();
  window.getSelection()?.selectAllChildren(docs);
  const usualMenu = vi.fn((event: Event) => event.defaultPrevented);
  window.addEventListener("contextmenu", usualMenu, { once: true });
  await userEvent.click(docs, { button: "right" });
  expect(usualMenu).toHaveReturnedWith(false);
  expect(state.choose).not.toHaveBeenCalled();

  window.getSelection()?.selectAllChildren(docs);
  await userEvent.click(screen.getByText("Check"), { button: "right" });
  expect(state.choose).toHaveBeenCalledOnce();
  window.getSelection()?.removeAllRanges();
});
