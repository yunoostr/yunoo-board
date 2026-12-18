import { InboxBetweenBotsItem, type EnvironmentId } from "@yunoo/contracts";
import { Schema } from "effect";
import { userEvent } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { render } from "../../../test/render";

vi.mock(import("~/state/bots"), async (original) => ({
  ...(await original()),
  useEnvironmentBots: () => ({ entries: [], loaded: true, answered: [] }),
}));

import { InboxBotExchange } from "./InboxBotExchange";

const message = (n: number, from: string, to: string, subject: string, body: string) => ({
  id: `m${n}`,
  type: "question" as const,
  fromBotId: from,
  fromThreadId: `t${n}`,
  toBotId: to,
  toThreadId: null,
  subject,
  body,
  links: {},
  inReplyTo: null,
  exchangeId: "m1",
  createdAt: `2026-01-01T10:0${n}:00.000Z`,
  status: n === 3 ? ("held" as const) : ("delivered" as const),
});

const item = Schema.decodeSync(InboxBetweenBotsItem)({
  id: "i1",
  threadId: "t1",
  botId: "arthur",
  projectId: "p1",
  title: "Release plan",
  summary: "",
  createdAt: "2026-01-01T10:00:00.000Z",
  readAt: null,
  doneAt: null,
  kind: "between-bots",
  exchangeId: "m1",
  messages: [
    message(
      1,
      "arthur",
      "romane",
      "Release plan",
      "Can you review the **plan**?\n\n- step one\n- step two",
    ),
    message(
      2,
      "romane",
      "arthur",
      "Re: Release plan",
      "See [the doc](https://example.com) and `code`.",
    ),
    message(3, "arthur", "romane", "Ship it", "Ship it\nafter lunch"),
  ],
});

it("folds the exchange, unfolds one line per message, and renders a body as Markdown", async () => {
  await using screen = await render(
    <InboxBotExchange item={item} environmentId={"env" as EnvironmentId} />,
  );
  const toggle = screen.getByRole("button", { name: "3 messages between arthur and romane" });
  await expect.element(toggle).toHaveAttribute("aria-expanded", "false");
  await userEvent.click(toggle);
  const rows = screen.getByRole("button", { name: /→/ });
  await expect.element(rows.nth(2)).toHaveTextContent("arthur → romane · Ship it");
  await userEvent.click(rows.nth(0));
  await expect
    .element(screen.getByRole("listitem").filter({ hasText: /^step one$/ }))
    .toBeInTheDocument();
  expect(screen.container.textContent).not.toContain("**");
  expect(screen.container.textContent).not.toContain("- step");
  await userEvent.click(rows.nth(0));
  expect(screen.container.textContent).not.toContain("step one");
});
