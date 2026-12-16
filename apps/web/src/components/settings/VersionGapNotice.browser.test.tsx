import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { VersionGapNotice } from "./VersionGapNotice";

it("tells an older server how to update and copies the command", async () => {
  const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  const screen = await render(
    <VersionGapNotice gap={{ side: "server", serverVersion: "0.3.0", appVersion: "0.3.1" }} />,
  );
  await expect.element(screen.getByText("Server on Yunoo 0.3.0, this app is 0.3.1.")).toBeVisible();
  await expect.element(screen.getByText("yunoo update")).toBeVisible();
  await screen.getByRole("button", { name: "Copy command" }).click();
  expect(writeText).toHaveBeenCalledWith("yunoo update");
});

it("shows the blocked connection's sentence with the same command", async () => {
  const screen = await render(
    <VersionGapNotice
      gap={{ side: "server", serverVersion: "", appVersion: "0.3.1" }}
      serverUpdateText="Server on Yunoo 0.3.0, this app is 0.3.1."
    />,
  );
  await expect.element(screen.getByText("Server on Yunoo 0.3.0, this app is 0.3.1.")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Copy command" })).toBeVisible();
});

it("asks a browser to update the app without a button", async () => {
  const screen = await render(
    <VersionGapNotice gap={{ side: "app", serverVersion: "0.3.2", appVersion: "0.3.1" }} />,
  );
  await expect.element(screen.getByText("Update this app to connect.")).toBeVisible();
  expect(screen.getByRole("button").elements()).toHaveLength(0);
});

it("runs the desktop update check without waiting and opens the Updates settings", async () => {
  const check = vi.fn(() => new Promise<void>(() => {}));
  vi.stubGlobal("desktopBridge", { updates: { check } });
  const screen = await render(
    <VersionGapNotice gap={{ side: "app", serverVersion: "0.3.2", appVersion: "0.3.1" }} />,
  );
  await screen.getByRole("button", { name: "Update the app" }).click();
  expect(check).toHaveBeenCalledOnce();
  await vi.waitFor(() => {
    expect(screen.router?.state.location.pathname).toBe("/settings/about");
    expect(screen.router?.state.location.hash).toBe("updates");
  });
  vi.unstubAllGlobals();
});
