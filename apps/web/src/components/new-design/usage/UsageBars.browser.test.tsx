import type { DailyTotals } from "@yunoo/shared/usageMerge";
import { page, userEvent } from "vite-plus/test/browser";
import { expect, it } from "vite-plus/test";

import "~/index.css";

import { render } from "../../../../test/render";
import { UsageBars } from "./UsageBars";

function day(name: string, claude: number, codex: number): DailyTotals {
  return {
    day: name,
    costUsd: claude + codex,
    totalTokens: 0,
    byProvider: new Map([
      ["claude", { costUsd: claude, totalTokens: 0 }],
      ["codex", { costUsd: codex, totalTokens: 0 }],
    ]),
  };
}

it("reads each day with the arrow keys, days without usage too", async () => {
  await using _screen = await render(
    <div style={{ width: 600 }}>
      <UsageBars
        providers={["claude", "codex"]}
        periods={["2026-12-01", "2026-12-02", "2026-12-03"]}
        totals={[day("2026-12-01", 8, 2), day("2026-12-03", 5, 0)]}
        metric="cost"
        hourly={false}
        timeZone="UTC"
        hour12
      />
    </div>,
  );
  const last = page.getByRole("img", { name: "Dec 3: $5.00, Claude Code $5.00" });
  const empty = page.getByRole("img", { name: "Dec 2: $0.00" });
  const first = page.getByRole("img", {
    name: "Dec 1: $10.00, Claude Code $8.00, Codex $2.00",
  });

  await userEvent.tab();
  await expect.element(last).toHaveFocus();
  await userEvent.keyboard("{ArrowLeft}");
  await expect.element(empty).toHaveFocus();
  await userEvent.keyboard("{Home}");
  await expect.element(first).toHaveFocus();

  // The highest day fills the plot, and the others are drawn to its scale.
  const drawn = (bar: Element) =>
    [...bar.children].reduce((sum, part) => sum + part.getBoundingClientRect().height, 0);
  const plot = first.element().getBoundingClientRect().height;
  expect(drawn(first.element())).toBeCloseTo(plot - 2, 0);
  expect(drawn(last.element())).toBeCloseTo(plot / 2, 0);
});
