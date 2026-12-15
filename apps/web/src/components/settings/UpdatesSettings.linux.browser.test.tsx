import type { DesktopUpdateState } from "@yunoo/contracts";
import { expect, it, vi } from "vite-plus/test";

import { act, render } from "../../../test/render";
import { SettingsScopeProvider } from "./SettingsScopeContext";
import { UpdatesSettings } from "./UpdatesSettings";

const common = { currentVersion: "0.3.0", lastCheckedAt: null, autoCheck: true } as const;
const DEB_URL =
  "https://github.com/yunoostr/yunoo-board/releases/download/v0.3.1/yunoo-0.3.1-amd64.deb";

it("links the new .deb and its apt command, and explains an install that cannot update", async () => {
  let publish: (state: DesktopUpdateState) => void = () => {};
  const openExternal = vi.fn(() => Promise.resolve(true));
  vi.stubGlobal("desktopBridge", {
    openExternal,
    updates: {
      getState: () =>
        Promise.resolve({
          ...common,
          status: "available",
          version: "0.3.1",
          manualInstall: {
            kind: "deb",
            url: DEB_URL,
            command: "sudo apt install ./yunoo-0.3.1-amd64.deb",
          },
        } satisfies DesktopUpdateState),
      onState: (listener: (state: DesktopUpdateState) => void) => {
        publish = listener;
        return () => {};
      },
    },
  });
  await using screen = await render(
    <SettingsScopeProvider search={{}} onChange={() => {}}>
      <UpdatesSettings />
    </SettingsScopeProvider>,
  );

  await expect
    .element(
      screen.getByText(
        "yunoo 0.3.1 is available. Download the new package, then install it with: sudo apt install ./yunoo-0.3.1-amd64.deb",
      ),
    )
    .toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Copy command" })).toBeVisible();
  await screen.getByRole("button", { name: "Download .deb" }).click();
  expect(openExternal).toHaveBeenCalledWith(DEB_URL);

  await act(() => publish({ ...common, status: "disabled", reason: "unsupported-install" }));
  await expect
    .element(
      screen.getByText("Updates are not available for this install. Download yunoo from GitHub."),
    )
    .toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Check for Updates" })).toBeDisabled();
  vi.unstubAllGlobals();
});
