import type { ThreadPendingApproval } from "@yunoo/client-runtime/state/thread-requests";
import { type AppCallApproval, BotId, EnvironmentId, RuntimeRequestId } from "@yunoo/contracts";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";

vi.mock("gt-react-native", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react-native")>();
  const sourceGT = await gt.getGT();
  return { ...gt, useGT: () => sourceGT, useMessages: () => gt.mFallback };
});
vi.mock("react-native", () => import("../automations/testing/nativeStubs"));
vi.mock("../../components/ui/AppText", () => ({
  // Like the real one: the font is set again on every text, also inside another.
  AppText: (props: { readonly children?: ReactNode; readonly className?: string }) => (
    <span className={cn("font-sans", props.className)}>{props.children}</span>
  ),
}));
vi.mock("../../components/ui/Button", () => import("../automations/testing/nativeStubs"));
vi.mock("../../components/ui/AppSymbol", () => import("../automations/testing/nativeStubs"));
vi.mock("../../components/BotFace", () => import("../automations/testing/nativeStubs"));
vi.mock("../../components/AppLogo", () => ({ AppLogo: () => null }));
vi.mock("../../state/bots", async () => {
  const { Atom } = await import("effect/reactivity");
  const none = Atom.make({ bots: null });
  return { shownBotsAtom: () => none };
});

import { cn } from "../../lib/cn";
import { PendingApprovalCard } from "./PendingApprovalCard";

const email = (args: AppCallApproval["arguments"]): AppCallApproval => ({
  bot: { id: BotId.make("plume"), name: "Plume" },
  askers: [{ id: BotId.make("juno"), name: "Juno", allowed: false }],
  app: { slug: "gmail", name: "Gmail" },
  account: { label: null, number: 2 },
  tool: { name: "GMAIL_SEND_EMAIL", title: "Send Email", kind: "write" },
  arguments: { recipient_email: "sophie@example.com", ...args },
});

const show = (
  appCall: AppCallApproval,
  more: {
    readonly canOperateThread?: boolean;
    readonly live?: boolean;
    readonly result?: { readonly _tag: "Success" | "Failure" };
  } = {},
) => {
  vi.useFakeTimers({ toFake: ["performance"] });
  const onRespond = vi.fn(async () => more.result);
  const approval = {
    requestId: RuntimeRequestId.make("request"),
    requestKind: "permission",
    createdAt: "2026-12-29T10:00:00.000Z",
    responseCapability: more.live === false ? "not_resumable" : "live",
    detail: "The whole request in English",
    appCall,
  } as ThreadPendingApproval;
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() =>
    root.render(
      <PendingApprovalCard
        environmentId={EnvironmentId.make("environment")}
        canOperateThread={more.canOperateThread ?? true}
        approval={approval}
        respondingApprovalId={null}
        onRespond={onRespond}
      />,
    ),
  );
  // The card has been there long enough to be read.
  vi.advanceTimersByTime(1000);
  return {
    onRespond,
    /** What is read on the card, without the marks that keep each text's direction. */
    text: () => container.textContent.replace(/[\u2068\u2069]/g, ""),
    buttons: () => [...container.querySelectorAll("button")],
    /** Each marked piece, with whether it and the text around it are in the code font. */
    marks: () =>
      [...container.querySelectorAll("span > span")].map((mark) => [
        mark.textContent.replace(/[\u2068\u2069]/g, "").trim(),
        mark.classList.contains("font-mono"),
        mark.parentElement!.classList.contains("font-mono"),
      ]),
    press: (name: string) =>
      act(async () =>
        [...container.querySelectorAll("button")]
          .find((button) => (button.getAttribute("aria-label") ?? button.textContent) === name)!
          .click(),
      ),
    [Symbol.dispose]: () => act(() => root.unmount()),
  };
};

afterEach(() => {
  vi.useRealTimers();
});

it("shows the whole call, and offers only to refuse it or allow it once", () => {
  using card = show(
    email({ subject: "Quote", bcc: "boss@example.com", unknown: { a: [1, null] } }),
  );
  const text = card.text();
  for (const shown of [
    "Plume wants to send an email",
    "account 2",
    "Juno",
    "sophie@example.com",
    "Quote",
    "boss@example.com",
    'unknown{"a": [1, null]}',
  ]) {
    expect(text).toContain(shown);
  }
  // The card stands for the message older clients show.
  expect(text).not.toContain("The whole request in English");
  expect(card.buttons().map((button) => button.textContent)).toEqual(["Send", "Refuse"]);
});

it.each([
  ["Refuse", "decline"],
  ["Send", "accept"],
])("answers once with %s, however often it is pressed", async (name, decision) => {
  using card = show(email({}), { result: { _tag: "Success" } });
  await act(async () => {
    const button = card.buttons().find((each) => each.textContent === name)!;
    button.click();
    button.click();
  });
  expect(card.buttons().every((button) => button.disabled)).toBe(true);
  expect(card.onRespond.mock.calls).toEqual([["request", decision]]);
});

it("takes the answer again when the first did not go", async () => {
  using card = show(email({}), { result: { _tag: "Failure" } });
  await card.press("Send");
  vi.advanceTimersByTime(1000);
  await card.press("Refuse");
  expect(card.onRespond.mock.calls).toEqual([
    ["request", "accept"],
    ["request", "decline"],
  ]);
});

it("ignores the second tap of a double tap that lands on the next card", async () => {
  const first = show(email({}), { result: { _tag: "Success" } });
  using next = show(email({ subject: "Another" }), { result: { _tag: "Success" } });
  await first.press("Send");
  // Answered here or on another device, the first leaves and the next takes its place.
  first[Symbol.dispose]();
  await next.press("Send");
  expect(next.onRespond).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1000);
  await next.press("Send");
  expect(next.onRespond).toHaveBeenCalledOnce();
});

it("says how much of a long text is cut, and opens it whole", async () => {
  const body = `Hello\u200b ${"word ".repeat(600)}the end`;
  using card = show(email({ body }));
  expect(card.text()).toContain("invisible character U+200B");
  expect(card.text()).toMatch(/Text cut: [\d,]+ more characters\./);
  expect(card.text()).not.toContain("the end");
  const all = card.buttons().find((button) => button.textContent === "Show all")!;
  await card.press(all.getAttribute("aria-label")!);
  expect(card.text()).toContain("the end");
  expect(card.text()).not.toContain("Text cut");
});

it("ignores the second tap of a double tap that opens or shortens a text", async () => {
  using card = show(email({ body: "word ".repeat(600) }), { result: { _tag: "Success" } });
  const toggle = (label: string) =>
    card.press(
      card
        .buttons()
        .find((button) => button.textContent === label)!
        .getAttribute("aria-label")!,
    );
  await toggle("Show all");
  await card.press("Send");
  vi.advanceTimersByTime(1000);
  await toggle("Show less");
  await card.press("Send");
  expect(card.onRespond).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1000);
  await card.press("Send");
  expect(card.onRespond.mock.calls).toEqual([["request", "accept"]]);
});

it("keeps one font in a text, marks included, so that Android draws its last lines", () => {
  using card = show(email({ unknown: "one\ntwo\u200b", body: "Hello\u200b" }));
  const marks = card.marks();
  expect(marks.map(([, mark]) => mark)).toEqual(marks.map(([, , around]) => around));
  expect(marks.filter(([, mono]) => mono).length).toBeGreaterThanOrEqual(2);
  expect(marks).toContainEqual(["invisible character U+200B", false, false]);
});

it("warns about an address with a letter that passes for another", () => {
  using card = show(email({ recipient_email: "s\u043ephie@example.com" }));
  expect(card.text()).toContain("U+043E");
  expect(card.text()).toContain("it may not be the right person");
});

it("cannot be answered by who may not, nor once nobody waits for the answer", () => {
  using denied = show(email({}), { canOperateThread: false });
  expect(denied.buttons().every((button) => button.disabled)).toBe(true);
  expect(denied.text()).toContain("This connection cannot respond to approvals.");
  using gone = show(email({}), { live: false });
  expect(gone.buttons()).toEqual([]);
  expect(gone.text()).toContain("no longer available");
});
