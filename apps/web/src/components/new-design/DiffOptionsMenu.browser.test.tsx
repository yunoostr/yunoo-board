import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { DiffOptionsMenu } from "./DiffOptionsMenu";

const choice = (value: boolean) => ({ value, onChange: vi.fn<(value: boolean) => void>() });

it("keeps every choice on how the changes show, and says which are on", async () => {
  const split = choice(false);
  const refresh = vi.fn<() => void>();
  const menu = (refreshing: boolean) => (
    <DiffOptionsMenu
      split={split}
      wrap={choice(true)}
      hideWhitespace={choice(false)}
      hideTests={null}
      onRefresh={refresh}
      refreshing={refreshing}
    />
  );
  await using screen = await render(menu(false));

  await screen.getByRole("button", { name: "Diff options" }).click();
  await expect
    .element(screen.getByRole("menuitemcheckbox", { name: "Wrap lines" }))
    .toHaveAttribute("aria-checked", "true");
  // No test file changed, so there is none to hide.
  await expect
    .element(screen.getByRole("menuitemcheckbox", { name: "Hide test files" }))
    .not.toBeInTheDocument();
  await screen.getByRole("menuitemcheckbox", { name: "Split diff view" }).click();
  expect(split.onChange.mock.calls[0]?.[0]).toBe(true);

  await screen.getByRole("menuitem", { name: "Refresh diff" }).click();
  expect(refresh).toHaveBeenCalledOnce();

  // The menu is closed by then: its button is what shows the refresh.
  const button = screen.getByRole("button", { name: "Diff options" });
  await expect.element(button).toHaveAttribute("aria-busy", "false");
  await screen.rerender(menu(true));
  await expect.element(button).toHaveAttribute("aria-busy", "true");
});
