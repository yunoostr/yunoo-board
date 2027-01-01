import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../test/render";
import { PendingWindow } from "./PendingWindow";
import { ToastProvider } from "./ui/toast";

it("gives the page back, with a message, when the code cannot load", async () => {
  const onCancel = vi.fn();
  const load = () => Promise.reject(new Error("offline"));
  await using _screen = await render(
    <ToastProvider>
      <PendingWindow load={load} onCancel={onCancel} />
    </ToastProvider>,
    { router: "/" },
  );
  await expect
    .element(page.getByText("This part of the app could not load.", { exact: false }))
    .toBeVisible();
  expect(onCancel).toHaveBeenCalledTimes(1);
});
