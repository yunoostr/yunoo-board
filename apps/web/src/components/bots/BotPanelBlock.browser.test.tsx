import type { Bot, BotId, EnvironmentId } from "@yunoo/contracts";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";

const PRIMARY = "primary" as EnvironmentId;
const bot = {
  id: "arthur" as BotId,
  name: "Arthur",
  role: "Reviewer",
  picture: { kind: "yunoo", color: "#38a8f5", accessory: "glasses" },
  projects: [],
  model: null,
  effort: null,
  permissions: "full-access",
  skills: [],
  createdAt: "2026-12-10T00:00:00.000Z",
  updatedAt: "2026-12-10T00:00:00.000Z",
} satisfies Bot;

const memory = vi.hoisted(() => vi.fn());

vi.mock(import("~/state/bots"), async (importOriginal) => ({
  ...(await importOriginal()),
  usePrimaryBots: () => ({ environmentId: PRIMARY, bots: [bot], loaded: true }),
  usePrimaryBotMemory: memory,
}));

import { BotPanelBlock } from "./BotPanelBlock";

it("shows the primary environment's bot", async () => {
  memory.mockReturnValue({ data: "", error: null });
  await using screen = await render(<BotPanelBlock environmentId={PRIMARY} botId={bot.id} />);
  await expect.element(screen.getByText("Arthur")).toBeInTheDocument();
});

it("renders nothing for a thread of another environment or an unknown bot", async () => {
  memory.mockClear();
  await using other = await render(
    <BotPanelBlock environmentId={"remote" as EnvironmentId} botId={bot.id} />,
  );
  await using missing = await render(
    <BotPanelBlock environmentId={PRIMARY} botId={"gone" as BotId} />,
  );
  expect(other.container.querySelector("[data-testid=bot-panel-block]")).toBeNull();
  expect(missing.container.querySelector("[data-testid=bot-panel-block]")).toBeNull();
  expect(memory).not.toHaveBeenCalled();
});
