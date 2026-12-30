import type { WorkingCopiesOutcome } from "@yunoo/client-runtime/state/thread-deletion";
import { EnvironmentId, ThreadId } from "@yunoo/contracts";
import { page, userEvent } from "vite-plus/test/browser";
import { expect, it } from "vite-plus/test";

import "~/index.css";
import { render } from "../../test/render";
import { requestConfirmDialog } from "../confirmDialog";
import { ConfirmDialogHost } from "./ConfirmDialogHost";
import { ThreadWorkingCopiesNotice } from "./ThreadWorkingCopiesNotice";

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

const outcomeOf = (over: Partial<WorkingCopiesOutcome> = {}): WorkingCopiesOutcome => ({
  goes: 0,
  undecided: 0,
  optional: 0,
  stays: [],
  offers: [],
  ...over,
});
const offers = [
  { environmentId: EnvironmentId.make("machine"), threadIds: [ThreadId.make("thread")] },
];

const ask = (
  outcome: Promise<WorkingCopiesOutcome>,
  { several = false, expected = true, automatic = false } = {},
) => {
  const choice = { deleteCopies: false };
  const confirmed = requestConfirmDialog("Delete it?\nThe conversation goes.", {
    variant: "destructive",
    body: (
      <ThreadWorkingCopiesNotice
        outcome={outcome}
        several={several}
        expected={expected}
        automatic={automatic}
        onDeleteCopiesChange={(next) => {
          choice.deleteCopies = next;
        }}
      />
    ),
  });
  return { choice, confirmed };
};
const dialog = () => page.getByRole("alertdialog", { name: "Delete it?" });
const cancel = () => userEvent.click(dialog().getByRole("button", { name: "Cancel" }));

it.each([
  ["goes", { goes: 1 }, /The working copy is deleted too/, /Files Git ignores/],
  ["may go", { undecided: 1 }, /The working copy may be deleted too/, /Files Git ignores/],
  [
    "stays",
    { stays: [{ reason: "unsent-work", count: 1 }] },
    /The working copy stays for now/,
    /^Work that was never sent$/,
  ],
  ["is gone already", {}, /No working copy left/, /already deleted/],
] as const)("says that the copy of one thread %s", async (_case, over, title, detail) => {
  await using _screen = await render(<ConfirmDialogHost />);
  const { confirmed } = ask(Promise.resolve(outcomeOf(over)));
  await expect.element(dialog().getByText(title)).toBeVisible();
  await expect.element(dialog().getByText(detail)).toBeVisible();
  await expect.element(dialog().getByRole("checkbox")).not.toBeInTheDocument();
  await cancel();
  expect(await confirmed).toBe(false);
});

it.each([true, false])(
  "warns before the answer where the machine deletes copies by itself (%s)",
  async (automatic) => {
    await using _screen = await render(<ConfirmDialogHost />);
    const { confirmed } = ask(new Promise(() => {}), { automatic });
    await expect.element(dialog().getByText("Checking the working copy…")).toBeVisible();
    const warning = expect.element(dialog().getByText(/Files Git ignores/));
    await (automatic ? warning.toBeVisible() : warning.not.toBeInTheDocument());
    await cancel();
    await confirmed;
  },
);

it("offers to delete the copy too, unticked", async () => {
  await using _screen = await render(<ConfirmDialogHost />);
  const { choice, confirmed } = ask(Promise.resolve(outcomeOf({ optional: 1, offers })));
  const box = dialog().getByRole("checkbox", { name: /Also delete the working copy/ });
  await expect.element(box).not.toBeChecked();
  expect(choice.deleteCopies).toBe(false);
  await userEvent.click(dialog().getByText("Also delete the working copy"));
  await expect.element(box).toBeChecked();
  expect(choice.deleteCopies).toBe(true);
  await userEvent.click(dialog().getByRole("button", { name: "Confirm" }));
  expect(await confirmed).toBe(true);
});

it("sums up the copies of several threads with numbers", async () => {
  await using _screen = await render(<ConfirmDialogHost />);
  const { confirmed } = ask(
    Promise.resolve(
      outcomeOf({
        goes: 2,
        optional: 1,
        offers,
        stays: [
          { reason: "unsent-work", count: 3 },
          { reason: "shared", count: 1 },
        ],
      }),
    ),
    { several: true },
  );
  for (const text of [
    "2 working copies are deleted too",
    "Also delete 1 working copy",
    "4 working copies stay for now",
    "Work that was never sent: 3",
    "Another thread uses it: 1",
  ])
    await expect.element(dialog().getByText(text, { exact: true })).toBeVisible();
  await cancel();
  await confirmed;
});

it("says nothing about a copy no thread has", async () => {
  await using _screen = await render(<ConfirmDialogHost />);
  const { confirmed } = ask(Promise.resolve(outcomeOf()), { expected: false });
  await expect.element(dialog()).toBeVisible();
  await expect.element(dialog().getByText(/working cop/)).not.toBeInTheDocument();
  await cancel();
  await confirmed;
});
