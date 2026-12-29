import { restingBody } from "@yunoo/client-runtime/bouille/figure";
import type { Bot, BotId } from "@yunoo/contracts";
import { expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import { InboxItemAvatar } from "../inbox/InboxItemParts";
import { StillBotAvatar } from "./BotAvatar";
import { BotFace } from "./BotFace";

const bot = {
  id: "lila" as BotId,
  name: "Lila",
  role: "Reviewer",
  // What an older version shows, and the real look beside it.
  picture: {
    kind: "yunoo",
    color: "#8b5cf6",
    accessory: "hardhat",
    look: { shape: "ears", color: "#c9b5f8", accessory: "cap" },
  },
  projects: [],
  model: null,
  effort: null,
  permissions: "full-access",
  skills: [],
  mergesAlone: false,
  createdAt: "2026-12-10T00:00:00.000Z",
  updatedAt: "2026-12-10T00:00:00.000Z",
} satisfies Bot;

it("draws the same bot in the chat, the lists and the inbox", async () => {
  await using screen = await render(
    <>
      <BotFace environmentId={null} bot={bot} size={36} />
      <StillBotAvatar environmentId={null} bot={bot} size={36} />
      <InboxItemAvatar environmentId={null} bot={bot} state="idle" size={36} className="size-9" />
    </>,
  );
  const drawings = [...screen.container.querySelectorAll("svg")];
  expect(drawings).toHaveLength(3);
  const wearing = drawings.map((svg) => svg.querySelector('[data-part="accessory"]')!.innerHTML);
  expect(new Set(wearing).size).toBe(1);
  for (const svg of drawings) {
    expect(svg.querySelector('[data-part="shadow"]')!.getAttribute("d")).toBe(
      restingBody("ears", "idle").shadow,
    );
    expect(svg.querySelector('[data-part="light"]')!.getAttribute("fill")).toBe("#c9b5f8");
  }
});
