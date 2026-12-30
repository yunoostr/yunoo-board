import { BotId, EnvironmentId } from "@yunoo/contracts";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vite-plus/test";

const directory = vi.hoisted(() => ({ lookup: {} as object }));
vi.mock("../../state/bot-directory", () => ({ useBotLookup: () => directory.lookup }));
vi.mock("../NdEmptyState", () => ({
  NdEmptyState: (props: { readonly children: ReactNode }) => props.children,
}));

import { ChatEmpty } from "./ChatEmpty";

const text = (botId: string | null, lookup: object = {}) => {
  directory.lookup = lookup;
  return renderToStaticMarkup(
    <ChatEmpty
      environmentId={EnvironmentId.make("studio")}
      botId={botId === null ? null : BotId.make(botId)}
    />,
  );
};

it("says whom to write to, and nothing else", () => {
  expect(text("felix", { status: "found", entry: { bot: { name: "Félix" } } })).toBe(
    "Write to Félix to get started.",
  );
  expect(text(null)).toBe("Write your first message.");
});

it("waits for the name of a bot on its way, and does without the one of a bot that is gone", () => {
  expect(text("felix", { status: "loading" })).toBe("");
  expect(text("felix", { status: "missing" })).toBe("Write your first message.");
});
