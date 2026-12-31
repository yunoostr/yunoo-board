import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { InboxActions } from "./InboxActions";

async function setup(onSend = vi.fn(async (_text: string) => true)) {
  const onPress = vi.fn();
  const screen = await render(
    <InboxActions
      primary={{ label: "Allow", onPress }}
      reply={{ placeholder: "Your reply to Arthur", onSend }}
      disabled={false}
      error={null}
    />,
  );
  return { screen, onPress, onSend };
}

it("sends the recommended answer, or a reply with the keyboard", async () => {
  const { screen, onPress, onSend } = await setup();
  await using _screen = screen;
  await userEvent.click(screen.getByRole("button", { name: "Allow" }));
  expect(onPress).toHaveBeenCalledOnce();
  await userEvent.click(screen.getByRole("button", { name: "Reply" }));
  const field = screen.getByRole("textbox", { name: "Your reply to Arthur" });
  await expect.element(field).toHaveFocus();
  await userEvent.keyboard("yes{Meta>}{Enter}{/Meta}");
  expect(onSend).toHaveBeenCalledWith("yes");
});

it("keeps Send off for a blank field and brings the buttons back on Cancel and Escape", async () => {
  const { screen, onSend } = await setup();
  await using _screen = screen;
  await userEvent.click(screen.getByRole("button", { name: "Reply" }));
  await userEvent.keyboard("   ");
  await expect.element(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
  await expect.element(screen.getByRole("button", { name: "Allow" })).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Reply" }));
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
