import { EnvironmentId, ThreadId } from "@yunoo/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../index.css";
import { act, render } from "../../test/render";
import { dispatchCommandPalette } from "../commandPaletteStore";
import { CommandPalette } from "./CommandPaletteHost";

const code = vi.hoisted(() => Promise.withResolvers<void>());
vi.mock("./CommandPalette", async (original) => {
  await code.promise;
  return original<typeof import("./CommandPalette")>();
});
vi.mock(import("../hooks/useActiveProjectTarget"), () => {
  const environmentId = EnvironmentId.make("env");
  const target = {
    environmentId,
    cwd: "/repo",
    projectName: "demo-app",
    threadRef: { environmentId, threadId: ThreadId.make("thread") },
  };
  return { useActiveProjectTarget: () => target };
});

it("gives the keys typed while waiting to the file search they were typed for", async () => {
  await using _screen = await render(<CommandPalette>{null}</CommandPalette>, { router: "/" });
  await act(() => dispatchCommandPalette({ _tag: "ToggleMode", mode: "files" }));
  await userEvent.keyboard("main");
  await act(() => code.resolve());
  const files = page.getByPlaceholder("Search files…");
  await expect.element(files).toHaveValue("main");

  // The palette behind it, and the next file search, start empty.
  await userEvent.keyboard("{Escape}");
  const search = page.getByTestId("command-palette").getByRole("combobox");
  await expect.element(files).not.toBeInTheDocument();
  await expect.element(search).toHaveValue("");
  await userEvent.keyboard("go to file");
  await userEvent.click(page.getByRole("option", { name: /^Go to file/ }));
  await expect.element(files).toHaveValue("");
});
