import type { InboxItem } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { inboxTicketLine } from "./inbox-ticket";

const line = (item: { title: string; ticket?: { label: string | null; title: string } }) =>
  inboxTicketLine(item as InboxItem);

describe("inboxTicketLine", () => {
  it("joins the label and the title of the ticket", () => {
    expect(line({ title: "Thread", ticket: { label: "YB-12", title: "Date picker" } })).toBe(
      "YB-12 · Date picker",
    );
  });
  it("shows the title of a ticket without a label", () => {
    expect(line({ title: "Thread", ticket: { label: null, title: "Date picker" } })).toBe(
      "Date picker",
    );
  });
  it("falls back to the thread title", () => {
    expect(line({ title: "Thread" })).toBe("Thread");
  });
});
