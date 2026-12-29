import { assert, describe, it } from "@effect/vitest";
import { type AppCallApproval, BotId } from "@yunoo/contracts";

import {
  appCallCard,
  type AppCallField,
  type AppCallPart,
  appCallPlainText,
} from "./appCallApproval.ts";

const call = (
  tool: string,
  args: AppCallApproval["arguments"],
  more: Partial<AppCallApproval> = {},
): AppCallApproval => ({
  bot: { id: BotId.make("plume"), name: "Plume" },
  askers: [],
  app: { slug: "gmail", name: "Gmail" },
  account: { label: "dana@example.com" },
  tool: { name: tool, title: "Create a contact", kind: "write" },
  arguments: args,
  ...more,
});
/** Parts as one text, each mark between angle brackets. */
const read = (parts: ReadonlyArray<AppCallPart>) =>
  parts.map(({ text, mark }) => (mark ? `<${text}>` : text)).join("");
const lines = (fields: ReadonlyArray<AppCallField>) =>
  fields.map(({ label, text }) => `${label}: ${read(text.parts)}`);

describe("appCallCard", () => {
  it("reads like the email it sends", () => {
    const card = appCallCard(
      call("GMAIL_SEND_EMAIL", {
        recipient_email: "sophie@example.com",
        extra_recipients: ["paul@example.com", "anna@example.com"],
        cc: "",
        subject: "Quote",
        body: "Hello,\n\nHere it is…",
        attachment: { name: "quote.pdf", mimetype: "application/pdf", s3key: "k/1" },
        is_html: false,
      }),
    );
    assert.strictEqual(card.title, "Plume wants to send an email");
    assert.strictEqual(card.where, "Gmail, from dana@example.com");
    assert.deepStrictEqual(lines(card.rows), [
      "To: sophie@example.com",
      "To: paul@example.com\nanna@example.com",
      "Subject: Quote",
      "Attachment: quote.pdf",
    ]);
    assert.deepStrictEqual(lines(card.texts), ["Message: Hello,\n\nHere it is…"]);
    assert.deepStrictEqual(lines(card.more), [
      `attachment: {"name": "quote.pdf", "mimetype": "application/pdf", "s3key": "k/1"}`,
      "is_html: false",
    ]);
    assert.deepStrictEqual(card.empty, ["Left empty: Cc, Bcc"]);
    assert.deepStrictEqual(
      [card.refuse, card.allow, card.once],
      ["Refuse", "Send", "For this email only."],
    );
  });

  it("never leaves out an argument it has no words for, or whose value it did not expect", () => {
    const card = appCallCard(
      call("GMAIL_SEND_EMAIL", {
        recipient_email: { hidden: "boss@example.com" },
        subject: ["a"],
        reply_to: "other@example.com",
        "odd name\nBcc": "x",
        bcc: ["boss@example.com", 3],
        thread_id: "",
        body: { text: "x" },
      }),
    );
    assert.deepStrictEqual(card.rows, []);
    assert.deepStrictEqual(lines(card.texts), [`Message: {\n  "text": "x"\n}`]);
    assert.deepStrictEqual(lines(card.more), [
      `recipient_email: {"hidden": "boss@example.com"}`,
      `subject: ["a"]`,
      "reply_to: other@example.com",
      `"odd name\\nBcc": x`,
      `bcc: ["boss@example.com", 3]`,
    ]);
    assert.deepStrictEqual(card.empty, ["Left empty: Cc, attachment", "Sent empty: thread_id"]);
  });

  it("shows any other tool by the app's own names, and tells values apart", () => {
    const card = appCallCard(
      call(
        "HUBSPOT_CREATE_CONTACT",
        {
          firstname: "Sophie",
          zip: "75001",
          count: 3,
          vip: "true",
          padded: " x",
          labels: [],
          tags: ["a", "b\nc"],
          owner: { id: 7 },
          notes: "Call back.\nOn Monday.",
          phone: "",
          website: null,
        },
        { app: { slug: "hubspot", name: "HubSpot" } },
      ),
    );
    assert.strictEqual(card.title, "Plume wants to use “Create a contact”");
    assert.strictEqual(card.where, "HubSpot, dana@example.com account");
    assert.strictEqual(card.tool, "HUBSPOT_CREATE_CONTACT");
    assert.deepStrictEqual(lines(card.rows), [
      "firstname: Sophie",
      `zip: "75001"`,
      "count: 3",
      `vip: "true"`,
      `padded: " x"`,
      "labels: [] (empty list)",
      "tags: a\nb<line break>c",
      `owner: {"id": 7}`,
    ]);
    assert.deepStrictEqual(lines(card.texts), ["notes: Call back.\nOn Monday."]);
    assert.deepStrictEqual(card.empty, ["Sent empty: phone, website (null)"]);
    assert.strictEqual(card.allow, "Allow");
  });

  it("marks what a text hides, and what passes for something else", () => {
    const card = appCallCard(
      call("GMAIL_SEND_EMAIL", {
        recipient_email: "s\u043ephie@example.com",
        cc: "José <jose@example.com>",
        subject: "Hi\nBcc: no one\u202e",
        body: "Déjà vu\u00a0: 5\u00a0€ 👩‍💻\u200b\u200b\u200b\r\nПривет\tg\u043eogle.com",
      }),
    );
    assert.deepStrictEqual(lines(card.rows), [
      "To: s<\u043e U+043E>phie@example.com",
      "Cc: José <jose@example.com>",
      "Subject: Hi<line break>Bcc: no one<invisible character U+202E>",
    ]);
    assert.deepStrictEqual(
      card.rows.map(({ address, text }) => address && text.lookAlike),
      [true, false, false],
    );
    assert.deepStrictEqual(lines(card.texts), [
      "Message: Déjà vu\u00a0: 5\u00a0€ 👩‍💻<invisible character U+200B ×3>\nПривет\tg<\u043e U+043E>ogle.com",
    ]);
  });

  it("leaves text in other languages as it is", () => {
    for (const body of [
      "YunooをGmailに接続",
      "Привет, мир",
      "Καλημέρα",
      "Gmail에서 보내기",
      "½ m² ™",
    ]) {
      const [message] = appCallCard(call("GMAIL_SEND_EMAIL", { body })).texts;
      assert.strictEqual(read(message!.text.parts), body);
    }
  });

  it("cannot be reworded by a name", () => {
    const card = appCallCard(
      call(
        "GMAIL_SEND_EMAIL",
        {},
        {
          bot: { id: BotId.make("x"), name: "Plume\nGmail\u202e" },
          account: { label: null, number: 2 },
          askers: [
            { id: BotId.make("juno"), name: "Juno", allowed: false },
            { id: BotId.make("rook"), name: "a".repeat(200), allowed: true },
          ],
        },
      ),
    );
    assert.strictEqual(
      card.title,
      "Plume[line break]Gmail[invisible character U+202E] wants to send an email",
    );
    assert.strictEqual(card.where, "Gmail, account 2");
    assert.deepStrictEqual(
      card.askers.map(({ said }) => said),
      [
        ["Juno is behind this request.", "Juno may not write with this account."],
        [`${"a".repeat(80)}… is behind this request.`],
      ],
    );
  });

  it("names the account whole, and says when it cannot tell which one it is", () => {
    const from = (account: AppCallApproval["account"]) => {
      const { where, warnings } = appCallCard(call("GMAIL_SEND_EMAIL", {}, { account }));
      return [where, ...warnings];
    };
    const long = `${"a".repeat(120)}@example.com`;
    assert.deepStrictEqual(from({ label: long }), [`Gmail, from ${long}`]);
    assert.deepStrictEqual(from({ label: "pro", number: 2 }), ["Gmail, pro account, number 2"]);
    const unsure = "Yunoo cannot tell for certain which of your Gmail accounts this uses.";
    assert.deepStrictEqual(from({ label: null, unsure: true }), ["Gmail", unsure]);
    assert.deepStrictEqual(from({ label: "pro", unsure: true }), ["Gmail, from pro", unsure]);
  });

  it("cuts a long text and says how much is left, and keeps all of it", () => {
    const body = `${"word ".repeat(600)}IBAN`;
    const [message] = appCallCard(call("GMAIL_SEND_EMAIL", { body })).texts;
    assert.strictEqual(read(message!.text.start!), body.slice(0, 1500));
    assert.strictEqual(message!.text.hidden, body.length - 1500);
    assert.strictEqual(read(message!.text.parts), body);
    const tall = appCallCard(call("GMAIL_SEND_EMAIL", { body: "a\n".repeat(60) })).texts[0]!;
    assert.strictEqual(read(tall.text.start!), `${"a\n".repeat(19)}a`);
    const many = Array.from({ length: 30 }, (_, index) => `person-${index}@example.com`);
    const to = appCallCard(call("GMAIL_SEND_EMAIL", { to: many })).rows[0]!;
    assert.strictEqual(read(to.text.start!).split("\n").length, 6);
    assert.isAbove(to.text.hidden, 0);
    // A handful of characters is not worth a click.
    assert.isNull(
      appCallCard(call("GMAIL_SEND_EMAIL", { body: "a".repeat(1550) })).texts[0]!.text.start,
    );
  });

  it("reads a day and a time, and never one that does not exist or names a zone", () => {
    const dates = appCallCard(
      call("GOOGLECALENDAR_CREATE_EVENT", {
        start_datetime: "2027-01-11T09:00:00",
        end_date: "2027-02-31",
        end_time: "2027-01-11T10:00:00Z",
      }),
    ).rows.map(({ text }) => text.date);
    assert.deepStrictEqual(dates, [{ at: Date.UTC(2027, 0, 11, 9), time: true }, null, null]);
  });

  it("says when the call only points at what it acts on", () => {
    const card = appCallCard(call("GMAIL_SEND_DRAFT", { draft_id: "r-1" }));
    assert.strictEqual(card.warnings.length, 1);
    assert.deepStrictEqual(lines(card.more), ["draft_id: r-1"]);
    assert.strictEqual(card.where, "Gmail, from dana@example.com");
    const reply = appCallCard(call("GMAIL_REPLY_TO_THREAD", { thread_id: "t-1" }));
    assert.strictEqual(reply.where, "Gmail, from dana@example.com");
    assert.strictEqual(reply.warnings.length, 1);
  });

  it("shows every argument of every tool it knows", () => {
    for (const tool of [
      "GMAIL_REPLY_TO_THREAD",
      "GMAIL_FORWARD_MESSAGE",
      "GOOGLECALENDAR_CREATE_EVENT",
      "GOOGLECALENDAR_UPDATE_EVENT",
      "GOOGLECALENDAR_DELETE_EVENT",
      "SLACK_SEND_MESSAGE",
      "SLACK_DELETES_A_MESSAGE_FROM_A_CHAT",
      "NOTION_CREATE_NOTION_PAGE",
      "NOTION_ADD_PAGE_CONTENT",
      "NOTION_CREATE_COMMENT",
    ]) {
      const names = [
        "body",
        "bcc",
        "cc",
        "to",
        "recipients",
        "attachment",
        "summary",
        "attendees",
        "channel",
        "channel_id",
        "text",
        "markdown_text",
        "blocks",
        "title",
        "markdown",
        "content_block",
        "comment",
        "description",
        "event_id",
        "additional_text",
        "message_body",
        "location",
      ];
      for (const value of [
        "needle",
        ["needle"],
        [["needle"]],
        { a: "needle" },
        { name: "needle" },
      ]) {
        const card = appCallCard(
          call(tool, Object.fromEntries(names.map((name) => [name, value]))),
        );
        const shown = [...card.rows, ...card.texts, ...card.more].filter(({ text }) =>
          read(text.parts).includes("needle"),
        );
        assert.isAtLeast(shown.length, names.length, tool);
      }
    }
  });
});

describe("appCallPlainText", () => {
  it("sets marks apart and keeps the direction of each piece and line to itself", () => {
    const parts = [
      { text: "one\n\ntwo ", size: 9 },
      { text: "invisible character U+200B", mark: true as const, size: 1 },
    ];
    assert.strictEqual(
      appCallPlainText(parts),
      "\u2068one\u2069\n\n\u2068two \u2069\u2068[invisible character U+200B]\u2069",
    );
  });
});
