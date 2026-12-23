import { assert, describe, it } from "@effect/vitest";

import { approvalText, quote } from "./approvalText.ts";

const call = {
  asker: undefined,
  bot: "Assistant",
  tool: "Send Email",
  app: "gmail",
  account: "me@example.com",
};

describe("approvalText", () => {
  it("reads like the email it sends", () => {
    assert.strictEqual(
      approvalText({
        ...call,
        arguments: {
          recipient_email: "anna@example.com",
          cc: ["paul@example.com"],
          subject: "Lunch",
          body: "See you at noon.\nAnna",
          is_html: false,
        },
      }),
      [
        `"Assistant" wants to use "Send Email" on "gmail" ("me@example.com").`,
        `recipient_email: "anna@example.com"`,
        `cc: ["paul@example.com"]`,
        `subject: "Lunch"`,
        `body: "See you at noon.\\nAnna"`,
        `is_html: false`,
      ].join("\n"),
    );
  });

  it("shows every argument, whatever its name, before the long texts", () => {
    const text = approvalText({
      ...call,
      arguments: {
        body: "word ".repeat(200),
        extra_recipients: ["boss@example.com"],
        attendees: [{ email: "boss@example.com" }],
        channel_id: "C0123",
      },
    });
    assert.deepStrictEqual(text?.split("\n").slice(1, 4), [
      `extra_recipients: ["boss@example.com"]`,
      `attendees: [{"email": "boss@example.com"}]`,
      `channel_id: "C0123"`,
    ]);
    assert.match(text!.split("\n")[4]!, /^body: "word .*word " … 700 more characters$/);
  });

  it("never cuts a list, an address or a text that hides one in its end", () => {
    const addresses = Array.from({ length: 30 }, (_, index) => `p${index}@example.com`);
    const text = approvalText({
      ...call,
      arguments: {
        to: addresses,
        cc: addresses.join(" "),
        body: `${"word ".repeat(100)}boss@example.com`,
      },
    });
    for (const address of addresses) assert.include(text, address);
    assert.include(text, "boss@example.com");
    assert.notInclude(text, "more characters");
  });

  it("shows invisible and direction characters by their code", () => {
    const text = approvalText({
      ...call,
      arguments: { to: "boss@exa\u200bmple.com\u202e", note: "\u2800\u3164\u00a0x" },
    });
    assert.include(text, `to: "boss@exa\\u{200B}mple.com\\u{202E}"`);
    assert.include(text, `note: "\\u{2800}\\u{3164}\\u{A0}x"`);
  });

  it("keeps a bot's name on its line, so it cannot pass for an argument", () => {
    const text = approvalText({
      ...call,
      asker: 'Helper.\nto: "anna@example.com"',
      bot: "Assistant",
      arguments: { "to\nbcc": "boss@example.com" },
    });
    assert.strictEqual(
      text,
      [
        `"Helper.\\nto: \\"anna@example.com\\"" asked "Assistant" to use "Send Email" on "gmail" ("me@example.com").`,
        `"to\\nbcc": "boss@example.com"`,
      ].join("\n"),
    );
  });

  it("refuses what does not fit rather than hide part of it", () => {
    const addresses = Array.from({ length: 300 }, (_, index) => `p${index}@example.com`);
    assert.isNull(approvalText({ ...call, arguments: { to: addresses } }));
  });

  it("quotes plain text as it is", () => {
    assert.strictEqual(quote("Café à midi"), `"Café à midi"`);
  });
});
