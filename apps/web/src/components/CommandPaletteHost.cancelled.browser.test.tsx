import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { act, render } from "../../test/render";
import { isCommandPaletteOpen, openCommandPalette } from "../commandPaletteBus";
import { CommandPalette } from "./CommandPaletteHost";

const code = vi.hoisted(() => Promise.withResolvers<void>());
vi.mock("./CommandPalette", async (original) => {
  await code.promise;
  return original<typeof import("./CommandPalette")>();
});

it("stays closed when its code arrives after the request was cancelled", async () => {
  await using screen = await render(
    <CommandPalette>
      <textarea aria-label="Message" />
    </CommandPalette>,
    { router: "/" },
  );
  const message = screen.getByLabelText("Message");
  await act(() => openCommandPalette());
  await userEvent.keyboard("{Escape}");

  await act(async () => {
    code.resolve();
    await import("./CommandPalette");
  });

  expect(isCommandPaletteOpen()).toBe(false);
  await expect.element(page.getByTestId("command-palette")).not.toBeInTheDocument();
  await userEvent.type(message, "2");
  await expect.element(message).toHaveValue("2");
});
