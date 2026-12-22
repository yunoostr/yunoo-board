import { page, userEvent } from "vite-plus/test/browser";
import { expect, it } from "vite-plus/test";

import "~/index.css";

import { render } from "../../../test/render";
import { Sidebar, SidebarInset, SidebarProvider, SidebarTrigger } from "./sidebar";

it("restores collapsed and expanded desktop state after remounting", async () => {
  await page.viewport(1280, 800);
  const storageKey = "sidebar_persistence_test";
  localStorage.removeItem(storageKey);
  const layout = () => (
    <SidebarProvider storageKey={storageKey}>
      <SidebarTrigger />
    </SidebarProvider>
  );
  {
    await using screen = await render(layout(), { router: false /* no routes involved */ });
    const trigger = screen.getByRole("button", { name: "Toggle Sidebar" });
    await expect.element(trigger).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(trigger);
    await expect.element(trigger).toHaveAttribute("aria-pressed", "false");
  }
  {
    await using screen = await render(layout(), { router: false /* no routes involved */ });
    const trigger = screen.getByRole("button", { name: "Toggle Sidebar" });
    await expect.element(trigger).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(trigger);
  }
  await using screen = await render(layout(), { router: false /* no routes involved */ });
  await expect
    .element(screen.getByRole("button", { name: "Toggle Sidebar" }))
    .toHaveAttribute("aria-pressed", "true");
  localStorage.removeItem(storageKey);
});

it("sets the inset on the frame as a sheet: 8px from the window, flush with an open sidebar", async () => {
  await page.viewport(1280, 800);
  localStorage.removeItem("sidebar_sheet_test");
  await using screen = await render(
    <SidebarProvider storageKey="sidebar_sheet_test">
      <Sidebar variant="inset" collapsible="offcanvas" />
      <SidebarInset>
        <SidebarTrigger />
      </SidebarInset>
    </SidebarProvider>,
    { router: false },
  );
  const sheet = () => {
    const element = document.querySelector('[data-slot="sidebar-inset"]')!;
    const rect = element.getBoundingClientRect();
    return {
      top: rect.top,
      right: innerWidth - rect.right,
      bottom: innerHeight - rect.bottom,
      left: rect.left,
      radius: getComputedStyle(element).borderTopLeftRadius,
    };
  };
  const gapRight = () =>
    document.querySelector('[data-slot="sidebar-gap"]')!.getBoundingClientRect().right;
  await expect.poll(() => sheet()).toMatchObject({ top: 8, right: 8, bottom: 8, radius: "14px" });
  expect(sheet().left).toBe(gapRight());

  await userEvent.click(screen.getByRole("button", { name: "Toggle Sidebar" }));
  await expect
    .poll(() => sheet())
    .toEqual({ top: 8, right: 8, bottom: 8, left: 8, radius: "14px" });

  // A phone has no frame: the sidebar is a sheet of its own and the chat fills the window.
  await page.viewport(375, 800);
  await expect.poll(() => sheet()).toEqual({ top: 0, right: 0, bottom: 0, left: 0, radius: "0px" });
});
