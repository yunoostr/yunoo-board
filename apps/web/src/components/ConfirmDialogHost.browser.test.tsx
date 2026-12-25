import { page, userEvent } from "vite-plus/test/browser";
import { expect, it } from "vite-plus/test";

import "~/index.css";
import { render } from "../../test/render";
import { requestConfirmDialog } from "../confirmDialog";
import { ConfirmDialogHost } from "./ConfirmDialogHost";

it("gives each question its own words and button, one after the other", async () => {
  await using _screen = await render(<ConfirmDialogHost />);
  const answers = [
    requestConfirmDialog(
      "Do it for real?\nIt will really write on VEL-50:\n• a comment: “Which page?”",
      { confirmLabel: "Write on VEL-50" },
    ),
    requestConfirmDialog("Stop this run here? The comment is not written.", {
      variant: "destructive",
      confirmLabel: "Stop here",
    }),
    requestConfirmDialog("Leave anyway?"),
  ];
  const answer = async (title: string, detail: RegExp | null, button: string) => {
    const dialog = page.getByRole("alertdialog", { name: title });
    await expect.element(dialog).toBeVisible();
    if (detail !== null) await expect.element(dialog.getByText(detail)).toBeVisible();
    expect(
      dialog
        .getByRole("button")
        .elements()
        .map((each) => each.textContent),
    ).toEqual(["Cancel", button]);
    await userEvent.click(dialog.getByRole("button", { name: button }));
  };
  await answer(
    "Do it for real?",
    /really write on VEL-50:\s+• a comment: “Which page\?”/,
    "Write on VEL-50",
  );
  await answer("Stop this run here?", /^The comment is not written\.$/, "Stop here");
  await answer("Leave anyway?", null, "Confirm");
  expect(await Promise.all(answers)).toEqual([true, true, true]);
});
