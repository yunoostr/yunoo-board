import { type AppCallApproval, type Bot, BotId } from "@yunoo/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { AppCallCard } from "./AppCallCard";

const bots = vi.hoisted(() => ({ list: [] as Array<unknown> }));
vi.mock("~/state/bots", async (original) => ({
  ...(await original<typeof import("~/state/bots")>()),
  useBotsOf: () => ({ environmentId: null, bots: bots.list as Array<Bot>, loaded: true }),
}));

const email = (
  args: AppCallApproval["arguments"],
  more: Partial<AppCallApproval> = {},
): AppCallApproval => ({
  bot: { id: BotId.make("plume"), name: "Plume" },
  askers: [],
  app: { slug: "gmail", name: "Gmail" },
  account: { label: "dana@example.com" },
  tool: { name: "GMAIL_SEND_EMAIL", title: "Send Email", kind: "write" },
  arguments: { recipient_email: "sophie@example.com", ...args },
  ...more,
});

it("shows the whole call in the person's language and answers with its own buttons", async () => {
  const onAnswer = vi.fn();
  await using screen = await render(
    <AppCallCard
      environmentId={null}
      disabled={false}
      onAnswer={onAnswer}
      appCall={email(
        { subject: "Devis", body: "Bonjour,\n\nVoici.", is_html: false, unknown: { a: 1 } },
        { askers: [{ id: BotId.make("juno"), name: "Juno", allowed: false }] },
      )}
    />,
    { locale: "fr" },
  );
  const card = screen.getByRole("group", { name: "Plume veut envoyer un e-mail" });
  await expect.element(card).toBeVisible();
  await expect.element(card.getByText("Gmail, depuis dana@example.com")).toBeVisible();
  await expect
    .element(
      card.getByText("Juno l’a demandé à Plume. Juno n’a pas le droit d’écrire avec ce compte."),
    )
    .toBeVisible();
  const element = card.element();
  expect(
    [...element.querySelectorAll("dl > div")].map((row) =>
      [...row.children].map((cell) => cell.textContent),
    ),
  ).toEqual([
    ["À", "sophie@example.com"],
    ["Objet", "Devis"],
    ["is_html", "false"],
    ["unknown", '{"a": 1}'],
  ]);
  expect(element.textContent).toContain("Laissé vide : Cc, Cci, pièce jointe");
  // Nothing of the card is left in English.
  expect(element.textContent).not.toMatch(/\b(wants|only|Left|Allow|Send|Decline|Cancel)\b/);

  await userEvent.tab();
  await expect.element(card.getByRole("button", { name: "Refuser" })).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  expect(onAnswer).toHaveBeenLastCalledWith("decline");
  await userEvent.tab();
  await expect.element(card.getByRole("button", { name: "Envoyer" })).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  expect(onAnswer).toHaveBeenLastCalledWith("accept");
  expect(onAnswer).toHaveBeenCalledTimes(2);
});

it("announces the fields of an app it has no words for as the app's own", async () => {
  await using screen = await render(
    <AppCallCard
      environmentId={null}
      disabled={false}
      onAnswer={() => {}}
      appCall={{
        ...email({}),
        tool: { name: "HUBSPOT_CREATE_CONTACT", title: "Create a contact", kind: "write" },
        account: { label: null, unsure: true },
        arguments: { Refuser: "Sophie" },
      }}
    />,
    { locale: "fr" },
  );
  const text = screen.getByRole("group").element().textContent;
  expect(text).toMatch(
    /HUBSPOT_CREATE_CONTACT.*de vos comptes Gmail.*Envoyé à l’app, avec ses propres motsRefuserSophie/,
  );
});

it("marks what hides in a text, and warns about an address that may be someone else's", async () => {
  await using screen = await render(
    <AppCallCard
      environmentId={null}
      disabled={false}
      onAnswer={() => {}}
      appCall={email({
        recipient_email: "s\u043ephie@example.com",
        subject: "Hi\nBcc: no one",
        body: "Hello\u200b\u200b\u202e",
      })}
    />,
  );
  expect(
    [...screen.container.querySelectorAll("[data-mark]")].map((mark) => mark.textContent),
  ).toEqual([
    "\u043e U+043E",
    "line break",
    "invisible character U+200B ×2",
    "invisible character U+202E",
  ]);
  await expect
    .element(screen.getByText("A letter in this address looks like another one", { exact: false }))
    .toBeVisible();
});

it("says a long text is cut, and opens all of it", async () => {
  const body = `${"word ".repeat(1200)}IBAN FR76`;
  await using screen = await render(
    <AppCallCard
      environmentId={null}
      disabled={false}
      onAnswer={() => {}}
      appCall={email({ body })}
    />,
  );
  await expect.element(screen.getByText("Text cut: 4,509 more characters.")).toBeVisible();
  expect(screen.container.textContent).not.toContain("IBAN");
  const button = screen.getByRole("button", { name: "Show all of Message" });
  await expect.element(button).toHaveAttribute("aria-expanded", "false");
  await button.click();
  await expect
    .element(screen.getByRole("button", { name: "Show less of Message" }))
    .toHaveAttribute("aria-expanded", "true");
  expect(screen.container.textContent).toContain(body);
});

it("cannot be answered twice, nor when the answer has nowhere to go", async () => {
  const onAnswer = vi.fn();
  const appCall = email({});
  await using screen = await render(
    <AppCallCard environmentId={null} disabled onAnswer={onAnswer} appCall={appCall} />,
  );
  await expect.element(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  await expect.element(screen.getByRole("button", { name: "Refuse" })).toBeDisabled();
  await screen.rerender(
    <AppCallCard
      environmentId={null}
      disabled={false}
      onAnswer={onAnswer}
      appCall={appCall}
      closed="No longer waiting"
      error="The server is gone"
    />,
  );
  expect(screen.container.querySelector("footer button")).toBeNull();
  await expect.element(screen.getByRole("status")).toHaveTextContent("No longer waiting");
  await expect.element(screen.getByRole("alert")).toHaveTextContent("The server is gone");
  expect(onAnswer).not.toHaveBeenCalled();
});

it("keeps everything inside a narrow card, whatever the texts", async () => {
  await page.viewport(360, 800);
  await using screen = await render(
    <div style={{ width: 320 }}>
      <AppCallCard
        environmentId={null}
        disabled={false}
        onAnswer={() => {}}
        appCall={email(
          {
            subject: "x".repeat(250),
            body: "y".repeat(400),
            [`field_${"z".repeat(120)}`]: "w".repeat(200),
          },
          { bot: { id: BotId.make("plume"), name: "P".repeat(300) } },
        )}
      />
    </div>,
  );
  const card = screen.getByRole("group").element();
  expect(card.getBoundingClientRect().width).toBeLessThanOrEqual(320);
  const right = card.getBoundingClientRect().right;
  for (const child of card.querySelectorAll("*")) {
    expect(child.getBoundingClientRect().right).toBeLessThanOrEqual(right + 1);
  }
});
