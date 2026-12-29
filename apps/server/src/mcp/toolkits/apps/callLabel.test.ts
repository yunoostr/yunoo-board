import { assert, it } from "@effect/vitest";

import { callLabel } from "./callLabel.ts";

it("keeps the words of a search, a title or a channel, and no address", () => {
  assert.deepStrictEqual(callLabel("GMAIL_FETCH_EMAILS", { query: "facture Cyclo Pro" }), {
    kind: "search",
    text: "facture Cyclo Pro",
  });
  assert.deepStrictEqual(
    callLabel("GMAIL_FETCH_EMAILS", { query: "from:someone@example.com facture" }),
    { kind: "search", text: "… facture" },
  );
  assert.deepStrictEqual(
    callLabel("GOOGLEDOCS_CREATE_DOCUMENT", { title: "A\u202e\nB", text: "x" }),
    {
      kind: "title",
      text: "A B",
    },
  );
  assert.deepStrictEqual(
    callLabel("SLACK_CHAT_POST_MESSAGE", { channel: "#général", text: "Hello" }),
    { kind: "channel", text: "#général" },
  );
  assert.strictEqual(
    callLabel("GMAIL_FETCH_EMAILS", { query: "x".repeat(2_000_000) })?.text.length,
    120,
  );
});

it("keeps nothing of a call it does not know how to name", () => {
  for (const [tool, args] of [
    ["GMAIL_SEND_EMAIL", { recipient_email: "a@example.com", subject: "Secret", body: "Secret" }],
    ["NOT_A_KNOWN_TOOL", { query: "Secret", title: "Secret" }],
    ["constructor", { query: "Secret" }],
    ["GMAIL_FETCH_EMAILS", {}],
    ["GMAIL_FETCH_EMAILS", { query: { nested: "Secret" } }],
    ["GMAIL_FETCH_EMAILS", { query: " \u200b " }],
    // An id, and a message put in place of a channel.
    ["SLACK_CHAT_POST_MESSAGE", { channel: "C024BE91L" }],
    ["SLACK_CHAT_POST_MESSAGE", { channel: "Secret words for a colleague" }],
  ] as const) {
    assert.isNull(callLabel(tool, args), tool);
  }
});
