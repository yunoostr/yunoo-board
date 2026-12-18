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
  mergesAlone: false,
  createdAt: "2026-12-10T00:00:00.000Z",
  updatedAt: "2026-12-10T00:00:00.000Z",
} satisfies Bot;

vi.mock(import("~/state/bots"), async (importOriginal) => ({
  ...(await importOriginal()),
  useBotsOf: (environmentId: EnvironmentId | null) => ({
    environmentId,
    bots: environmentId === PRIMARY ? [bot] : [],
    loaded: true,
  }),
}));

import { SidebarThreadBotFace, SidebarThreadBotLine } from "./SidebarThreadBot";

it("shows the bot's face on the row and its name in the hover card", async () => {
  await using face = await render(<SidebarThreadBotFace environmentId={PRIMARY} botId={bot.id} />);
  await using line = await render(<SidebarThreadBotLine environmentId={PRIMARY} botId={bot.id} />);
  await expect.element(face.getByRole("img", { name: "Arthur" })).toBeInTheDocument();
  await expect.element(line.getByText("Arthur")).toBeInTheDocument();
});

it("shows nothing for a bot the thread's environment does not have", async () => {
  await using face = await render(
    <SidebarThreadBotFace environmentId={"remote" as EnvironmentId} botId={bot.id} />,
  );
  await using line = await render(
    <SidebarThreadBotLine environmentId={PRIMARY} botId={"gone" as BotId} />,
  );
  expect(face.container.textContent).toBe("");
  expect(face.container.querySelector("[role=img]")).toBeNull();
  expect(line.container.textContent).toBe("");
});
