import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { InboxActions } from "./InboxActions";

async function setup(onSend = vi.fn(async (_text: string) => true)) {
  const onPress = vi.fn();
  const onStop = vi.fn();
  const screen = await render(
    <InboxActions
      primary={{ label: "Allow", onPress }}
      stop={{ label: "Deny", onPress: onStop }}
      reply={{ placeholder: "Your reply to Arthur", onSend }}
      disabled={false}
      error={null}
    />,
  );
  return { screen, onPress, onStop, onSend };
}

// The component reads the clock when the item opens; tests move it past the guard.
const clock = () => vi.spyOn(Date, "now").mockReturnValue(0);
const afterGuard = (now: ReturnType<typeof clock>) => now.mockReturnValue(500);

it("ignores Y right after the item opens, and Y and R when shortcuts are off", async () => {
  using now = clock();
  const first = await setup();
  await using _first = first.screen;
  await userEvent.keyboard("y");
  expect(first.onPress).not.toHaveBeenCalled();
  afterGuard(now);
  await userEvent.keyboard("y");
  expect(first.onPress).toHaveBeenCalledOnce();
  const onPress = vi.fn();
  await using off = await render(
    <InboxActions
      primary={{ label: "Allow", onPress }}
      reply={{ placeholder: "Your reply", onSend: async () => true }}
      shortcuts={false}
      disabled={false}
      error={null}
    />,
  );
  afterGuard(now);
  await userEvent.keyboard("y");
  await userEvent.keyboard("r");
  expect(onPress).not.toHaveBeenCalled();
  expect(off.container.querySelector("textarea")).toBeNull();
});

it("sends the recommended answer on Y and replies on R", async () => {
  using now = clock();
  const { screen, onPress, onSend } = await setup();
  await using _screen = screen;
  afterGuard(now);
  await userEvent.keyboard("y");
  expect(onPress).toHaveBeenCalledOnce();
  await userEvent.keyboard("r");
  const field = screen.getByRole("textbox", { name: "Your reply to Arthur" });
  await expect.element(field).toHaveFocus();
  await expect.element(field).toHaveValue("");
  // Typed in the field, y and r are letters.
  await userEvent.keyboard("yes r");
  await expect.element(field).toHaveValue("yes r");
  expect(onPress).toHaveBeenCalledOnce();
  await userEvent.keyboard("{Meta>}{Enter}{/Meta}");
  expect(onSend).toHaveBeenCalledWith("yes r");
});

it("keeps Send off for a blank field and brings the buttons back on Cancel and Escape", async () => {
  const { screen, onSend } = await setup();
  await using _screen = screen;
  await userEvent.click(screen.getByRole("button", { name: "Reply" }));
  await userEvent.keyboard("   ");
  await expect.element(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await expect.element(screen.getByRole("button", { name: "Allow" })).toBeVisible();
  await userEvent.keyboard("r");
  await userEvent.keyboard("{Escape}");
  await expect.element(screen.getByRole("button", { name: "Allow" })).toBeVisible();
  expect(onSend).not.toHaveBeenCalled();
});

it("keeps the text when the send fails", async () => {
  const { screen } = await setup(vi.fn(async (_text: string) => false));
  await using _screen = screen;
  await userEvent.click(screen.getByRole("button", { name: "Reply" }));
  await userEvent.type(screen.getByRole("textbox"), "later");
  await userEvent.click(screen.getByRole("button", { name: "Send" }));
  await expect.element(screen.getByRole("textbox")).toHaveValue("later");
});
