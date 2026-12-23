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

  it("shows every argument, whatever its name, and long texts last and whole", () => {
    const body = `${"word ".repeat(200)}IBAN FR76 3000 6000 0112 3456 7890 189 ${"word ".repeat(200)}`;
    const text = approvalText({
      ...call,
      arguments: {
        body,
        extra_recipients: ["boss@example.com"],
        attendees: [{ email: "boss@example.com" }],
        channel_id: "C0123",
      },
    });
    assert.deepStrictEqual(text?.split("\n").slice(1), [
      `extra_recipients: ["boss@example.com"]`,
      `attendees: [{"email": "boss@example.com"}]`,
      `channel_id: "C0123"`,
      `body: ${quote(body)}`,
    ]);
  });

  it("folds empty texts and nulls into one line that names them, never an empty list", () => {
    const empties = Object.fromEntries(
      Array.from({ length: 148 }, (_, index) => [`field_${index}`, index % 2 === 0 ? "" : null]),
    );
    const text = approvalText({
      ...call,
      arguments: { ...empties, labels: [], bcc: "boss@example.com" },
    });
    const lines = text!.split("\n").slice(1);
    assert.deepStrictEqual(lines.slice(0, 2), [`labels: []`, `bcc: "boss@example.com"`]);
    assert.match(lines[2]!, /^Empty: field_0, field_1, .*, field_147$/);
    assert.strictEqual(lines.length, 3);
  });

  it("refuses what is too much to read rather than leave any of it out", () => {
    const fields = Object.fromEntries(Array.from({ length: 41 }, (_, index) => [`f${index}`, "x"]));
    assert.isNull(approvalText({ ...call, arguments: fields }));
    assert.isNull(approvalText({ ...call, arguments: { body: "word ".repeat(2000) } }));
    const addresses = Array.from({ length: 30 }, (_, index) => `p${index}@example.com`);
    const text = approvalText({ ...call, arguments: { to: addresses, cc: addresses.join(" ") } });
    for (const address of addresses) assert.include(text, address);
  });

  it("shows letters that only look like ASCII in an address or a link", () => {
    const text = approvalText({
      ...call,
      arguments: {
        to: "boss@g\u043e\u043egle.com",
        link: "https://p\u0430ypal.com",
        body: "Caf\u00e9",
      },
    });
    assert.include(text, `to: "boss@g\\u{43E}\\u{43E}gle.com"`);
    assert.include(text, `link: "https://p\\u{430}ypal.com"`);
    assert.include(text, `body: "Café"`);
  });

  it("shows letters of another alphabet mixed into a Latin word, and stand-in characters", () => {
    assert.strictEqual(quote("g\u043e\u043egle.com"), `"g\\u{43E}\\u{43E}gle.com"`);
    assert.strictEqual(quote("boss @ g\u043e\u043egle.com"), `"boss @ g\\u{43E}\\u{43E}gle.com"`);
    assert.strictEqual(quote("boss\uff20example.com"), `"boss\\u{FF20}example.com"`);
    assert.strictEqual(quote("\uff47oogle"), `"\\u{FF47}oogle"`);
    // A whole word or text in one alphabet reads as it is.
    assert.strictEqual(quote("Привет, мир"), `"Привет, мир"`);
    assert.strictEqual(quote("こんにちは"), `"こんにちは"`);
    assert.strictEqual(quote("Déjà à l'école"), `"Déjà à l'école"`);
  });

  it("shows invisible and direction characters by their code", () => {
    const text = approvalText({
      ...call,
      arguments: { to: "boss@exa\u200bmple.com\u202e", note: "\u2800\u3164\u00a0x" },
    });
    assert.include(text, `to: "boss@exa\\u{200B}mple.com\\u{202E}"`);
    assert.include(text, `note: "\\u{2800}\\u{3164}\\u{A0}x"`);
    assert.strictEqual(quote(`a${"\u3164".repeat(200)}b`), `"a\\u{3164 ×200}b"`);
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

  it("quotes plain text as it is", () => {
    assert.strictEqual(quote("Café à midi"), `"Café à midi"`);
  });
});
