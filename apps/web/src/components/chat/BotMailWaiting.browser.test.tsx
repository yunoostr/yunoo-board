import type { Bot, BotId, BotMessage, EnvironmentId, ThreadId } from "@yunoo/contracts";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";

const VPS = "vps" as EnvironmentId;
const MAC = "mac" as EnvironmentId;
const arthurTask = "arthur-task" as ThreadId;
const camille = {
  id: "camille" as BotId,
  name: "Camille",
  picture: { kind: "yunoo", color: "#38a8f5", accessory: "glasses" },
} as Bot;
const handoff = {
  id: "m1",
  type: "handoff",
  fromBotId: "arthur",
  fromThreadId: arthurTask,
  toBotId: camille.id,
  inReplyTo: null,
} as BotMessage;

const mailOf = vi.hoisted(() => vi.fn());

vi.mock(import("~/state/bots"), async (importOriginal) => ({
  ...(await importOriginal()),
  // Only the VPS holds this mail and this Camille.
  useBotMail: (environmentId: EnvironmentId | null) => mailOf(environmentId),
  useEnvironmentBots: () => ({
    entries: [{ environmentId: VPS, bot: camille }],
    loaded: true,
    answered: [VPS],
  }),
}));

import { BotMailWaiting } from "./BotMailWaiting";

it("waits on the bot of the thread's own environment", async () => {
  mailOf.mockImplementation((environmentId) => (environmentId === VPS ? [handoff] : []));
  await using vps = await render(
    <BotMailWaiting threadRef={{ environmentId: VPS, threadId: arthurTask }} />,
  );
  await expect.element(vps.getByText("Waiting for Camille's reply")).toBeInTheDocument();
  await using mac = await render(
    <BotMailWaiting threadRef={{ environmentId: MAC, threadId: arthurTask }} />,
  );
  expect(mac.container.textContent).not.toContain("Waiting for");
  expect(mailOf).toHaveBeenCalledWith(MAC);
});
