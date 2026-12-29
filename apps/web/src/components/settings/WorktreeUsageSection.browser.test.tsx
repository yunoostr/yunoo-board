import { EnvironmentId, ThreadId, type WorktreeUsage } from "@yunoo/contracts";
import type { ComponentProps } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { WorktreeUsageSection } from "./WorktreeUsageSection";

const GB = 1024 ** 3;
const USAGE: WorktreeUsage = {
  status: "ready",
  cleaning: false,
  count: 12,
  measuredCount: 12,
  bytes: 38 * GB,
  reclaimable: null,
  kept: [],
  lastCleanup: null,
};

const show = (
  usage: Partial<WorktreeUsage>,
  props: Partial<ComponentProps<typeof WorktreeUsageSection>> = {},
) =>
  render(
    <WorktreeUsageSection
      machine={{
        environmentId: EnvironmentId.make("studio"),
        label: "studio",
        usage: { ...USAGE, ...usage },
        reclaimable: usage.reclaimable ?? null,
        deletesIgnoredFiles: true,
        isEnabling: false,
      }}
      isCleanupOn
      onEnableCleanup={() => {}}
      onMeasure={() => {}}
      onOpenThread={() => {}}
      {...props}
    />,
  );

it("says why a copy with unsent work was kept and opens its thread", async () => {
  vi.setSystemTime(Date.parse("2026-12-22T11:00:00Z"));
  using _clock = { [Symbol.dispose]: () => vi.useRealTimers() };
  const onOpenThread = vi.fn();
  await using screen = await show(
    {
      kept: [
        {
          threadId: ThreadId.make("invoices"),
          threadTitle: "Fix invoice sorting",
          projectTitle: "Billing",
          reason: "unsent-work",
          bytes: 3 * GB,
        },
      ],
      lastCleanup: { finishedAt: "2026-12-22T09:00:00.000Z", removed: 6, bytesFreed: 11 * GB },
    },
    { onOpenThread },
  );
  expect(screen.container.textContent).toContain("Disk space on studio");
  expect(screen.container.textContent).toContain(
    "6 working copies deleted, 11.0 GB freed, 2h ago.",
  );
  await page.getByRole("button", { name: /Kept/ }).click();
  await expect
    .element(
      page.getByText("Has work that was never sent. Push it or merge it to free this space."),
    )
    .toBeVisible();
  await expect.element(page.getByText("Billing · 3.00 GB")).toBeVisible();
  await page.getByRole("button", { name: "Open thread" }).click();
  expect(onOpenThread).toHaveBeenCalledWith("invoices");
});

it("offers cleanup with what goes, only when there is something to free", async () => {
  const onEnableCleanup = vi.fn();
  await using screen = await show(
    { reclaimable: { count: 5, bytes: 21 * GB } },
    { isCleanupOn: false, onEnableCleanup },
  );
  expect(screen.container.textContent).toContain("About 21.0 GB can be freed");
  expect(screen.container.textContent).toContain("Files Git ignores, such as .env, go too.");
  await page.getByRole("button", { name: "Turn on cleanup" }).click();
  expect(onEnableCleanup).toHaveBeenCalledOnce();
});

it("says cleanup is running", async () => {
  await using screen = await show({ cleaning: true });
  expect(screen.container.textContent).toContain("Cleanup is running.");
});

it("never gives a partial size as the whole", async () => {
  const onMeasure = vi.fn();
  await using screen = await show({ measuredCount: 9 }, { onMeasure });
  expect(screen.container.textContent).toContain("They take at least 38.0 GB.");
  await page.getByRole("button", { name: "Try again" }).click();
  expect(onMeasure).toHaveBeenCalledOnce();
});
