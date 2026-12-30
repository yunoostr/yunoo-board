import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../../test/render";
import { SidebarProvider, useSidebar } from "../../ui/sidebar";
import { FoldedBar } from "./FoldedBar";

function Bar() {
  const { open, toggleSidebar } = useSidebar();
  return (
    <button type="button" onClick={toggleSidebar}>
      {open ? "Bar open" : "Bar folded"}
    </button>
  );
}

const frame = (review: string | null, defaultOpen = true) => (
  <SidebarProvider defaultOpen={defaultOpen}>
    <Bar />
    {review === null ? null : <FoldedBar key={review} />}
  </SidebarProvider>
);

const cleanSession = () => ({ [Symbol.dispose]: () => sessionStorage.clear() });

it("keeps the bar folded from one pull request to the next, then gives it back", async () => {
  using _ = cleanSession();
  await page.viewport(1280, 800);
  await using screen = await render(frame("first"));
  await expect.element(screen.getByText("Bar folded")).toBeVisible();
  const seen: Array<string | null> = [];
  const bar = screen.getByRole("button").element();
  const observer = new MutationObserver(() => seen.push(bar.textContent));
  observer.observe(bar, { childList: true, characterData: true, subtree: true });
  await screen.rerender(frame("second"));
  await screen.rerender(frame("third"));
  observer.disconnect();
  expect([...seen, bar.textContent].every((text) => text === "Bar folded")).toBe(true);
  await screen.rerender(frame(null));
  await expect.element(screen.getByText("Bar open")).toBeVisible();
});

it("leaves the bar as the person put it", async () => {
  using _ = cleanSession();
  await page.viewport(1280, 800);
  await using screen = await render(frame("first"));
  await screen.getByText("Bar folded").click();
  await screen.rerender(frame("second"));
  await expect.element(screen.getByText("Bar open")).toBeVisible();

  await using folded = await render(frame("first", false));
  await folded.rerender(frame(null, false));
  await expect.element(folded.getByText("Bar folded")).toBeVisible();
});
