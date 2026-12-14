import type { DesktopUpdateState } from "@yunoo/contracts";
import { expect, it, vi } from "vite-plus/test";

import { act, render } from "../../../test/render";
import { SettingsScopeProvider } from "./SettingsScopeContext";
import { UpdatesSettings } from "./UpdatesSettings";

const disabled = (reason: Extract<DesktopUpdateState, { status: "disabled" }>["reason"]) =>
  ({
    currentVersion: "0.3.0",
    lastCheckedAt: null,
    autoCheck: true,
    status: "disabled",
    reason,
  }) satisfies DesktopUpdateState;

it("tells a macOS app outside Applications why it cannot update and offers to move it", async () => {
  let publish: (state: DesktopUpdateState) => void = () => {};
  const moveToApplications = vi.fn(() => Promise.resolve(true));
  vi.stubGlobal("desktopBridge", {
    updates: {
      getState: () => Promise.resolve(disabled("not-in-applications")),
      onState: (listener: (state: DesktopUpdateState) => void) => {
        publish = listener;
        return () => {};
      },
      moveToApplications,
    },
  });
  await using screen = await render(
    <SettingsScopeProvider search={{}} onChange={() => {}}>
      <UpdatesSettings />
    </SettingsScopeProvider>,
  );

  await expect
    .element(screen.getByText("Move yunoo to the Applications folder to get updates."))
    .toBeVisible();
  await screen.getByRole("button", { name: "Move to Applications" }).click();
  expect(moveToApplications).toHaveBeenCalledOnce();

  await act(() => publish(disabled("read-only")));
  await expect
    .element(
      screen.getByText("yunoo cannot update itself here. Move it to the Applications folder."),
    )
    .toBeVisible();
  expect(screen.getByRole("button", { name: "Move to Applications" }).elements()).toHaveLength(0);

  await act(() => publish(disabled("unsigned")));
  await expect
    .element(screen.getByText("Updates need a signed build. Download yunoo from GitHub."))
    .toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Check for Updates" })).toBeDisabled();
  vi.unstubAllGlobals();
});
