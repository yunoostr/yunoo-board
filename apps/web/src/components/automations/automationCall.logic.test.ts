import {
  type AutomationCall,
  AutomationId,
  type AutomationInternetDoor,
  type ServerAuthPolicy,
} from "@yunoo/contracts";
import { expect, it } from "vite-plus/test";

import {
  type AddressKnown,
  callInfoName,
  callPaths,
  internetStanding,
  learnAddress,
  onlyItsComputerCalls,
  shownAddress,
} from "./automationCall.logic";

const call = (body: AutomationCall["body"], query: AutomationCall["query"] = {}) => ({
  receivedAt: "2026-12-24T15:42:00.000Z",
  method: "POST",
  query,
  headers: { "content-type": "application/json" },
  body,
});

it("lists each value a call brings, through its objects and its lists", () => {
  expect(
    callPaths(
      call(
        {
          amount: 129,
          customer: { name: "Léa Martin", phone: null },
          items: [{ name: "Table" }, { name: "Chaise", color: "bleu" }],
          tags: ["neuf"],
          nothing: {},
        },
        { source: "boutique" },
      ),
    ),
  ).toEqual([
    ["body", "amount"],
    ["body", "customer", "name"],
    ["body", "customer", "phone"],
    ["body", "items", "name"],
    ["body", "items", "color"],
    ["body", "tags"],
    ["query", "source"],
  ]);
});

it("lists a text as one info, and nothing for an empty one or for what is not a call", () => {
  expect(callPaths(call("Bonjour"))).toEqual([["body"]]);
  expect(callPaths(call(""))).toEqual([]);
  expect(callPaths({ title: "An issue", body: "Its description" })).toEqual([]);
  expect(callPaths(undefined)).toEqual([]);
});

it("leaves out what a graph cannot name, which would refuse the whole draft", () => {
  const deep = Array.from({ length: 12 }).reduce<AutomationCall["body"]>(
    (inside) => ({ in: inside }),
    "found",
  );
  expect(callPaths(call({ ["k".repeat(101)]: 1, "": 2, ok: 3, deep }))).toEqual([["body", "ok"]]);
  const many = Object.fromEntries(Array.from({ length: 500 }, (_, index) => [`f${index}`, index]));
  expect(callPaths(call(many))).toHaveLength(200);
});

it("names a field in readable words", () => {
  expect(callInfoName(["amount"])).toBe("Amount");
  expect(callInfoName(["customer", "first_name"])).toBe("Customer › First name");
  expect(callInfoName(["paymentIntent"])).toBe("Payment Intent");
  expect(callInfoName(["_"])).toBe("_");
});

it("never shows the whole address", () => {
  const shown = shownAddress("https://home.example:3773/api/hooks/auto-a1/not-a-real-address-wxyz");
  expect(shown).toBe("https://home.example:3773/…wxyz");
});

const LOOPBACK = "http://127.0.0.1:4100/";
const access = (policy: ServerAuthPolicy, reachedBy: ReadonlyArray<"lan" | "tailnet"> = []) => ({
  auth: {
    policy,
    bootstrapMethods: [],
    sessionMethods: [],
    sessionCookieName: "yunoo",
  },
  directEndpoints: reachedBy.map((kind) => ({ kind, httpBaseUrl: "http://server.example/" })),
});

it.each([
  ["a browser on a server that listens to its computer alone", access("loopback-browser"), true],
  ["the desktop app", access("desktop-managed-local"), true],
  ["a server open to the network", access("remote-reachable", ["lan"]), false],
  ["the desktop app with network access", access("remote-reachable"), false],
  ["a server served over Tailscale", access("loopback-browser", ["tailnet"]), false],
  ["the desktop app served over Tailscale", access("desktop-managed-local", ["tailnet"]), false],
  [
    "a server that does not say how it is reached",
    { auth: access("loopback-browser").auth },
    false,
  ],
  ["a server not heard from yet", null, false],
])("promises that only its computer calls when the server does: %s", (_, config, expected) => {
  expect(
    onlyItsComputerCalls({ baseUrl: LOOPBACK, target: "PrimaryConnectionTarget", config }),
  ).toBe(expected);
});

it("promises nothing over SSH, from another address, or before it is connected", () => {
  const config = access("loopback-browser");
  const target = "PrimaryConnectionTarget";
  expect(onlyItsComputerCalls({ baseUrl: LOOPBACK, target: "SshConnectionTarget", config })).toBe(
    false,
  );
  expect(onlyItsComputerCalls({ baseUrl: "https://home.example/", target, config })).toBe(false);
  expect(onlyItsComputerCalls({ baseUrl: null, target, config })).toBe(false);
  expect(onlyItsComputerCalls({ baseUrl: LOOPBACK, target: undefined, config })).toBe(false);
});

const ID = AutomationId.make("a1");
const OPEN = { isOpen: true, allowsUnsigned: false };
const CLOSED = { isOpen: false, allowsUnsigned: false };
const list = (...ids: ReadonlyArray<string>): AutomationInternetDoor => ({
  state: "open",
  origin: "https://box.tail1234.ts.net:8443",
  addresses: ids.map((id) => ({ id: AutomationId.make(id), allowsUnsigned: false })),
});
const NONE = list("a2");
const LISTED = list("a1", "a2");
type News = Parameters<typeof learnAddress>[2];
const listed = (door: AutomationInternetDoor): News => ({ kind: "listed", door });
/** An answer to what was asked while `since` was the last list. */
const answered = (
  internet: AddressKnown["internet"],
  since: AutomationInternetDoor | null = null,
): News => ({ kind: "answered", internet, since });
const unanswered: News = { kind: "unanswered" };
const lost: News = { kind: "lost" };

it.each<
  readonly [
    said: string,
    editor: AddressKnown["internet"],
    news: ReadonlyArray<News>,
    ReturnType<typeof internetStanding>,
  ]
>([
  ["what the editor was loaded with, at first", CLOSED, [], "devices"],
  ["a first reading, newer than the editor", CLOSED, [answered(OPEN)], "open"],
  ["a first reading that fails", CLOSED, [unanswered], "unanswered"],
  ["a list, newer than the editor", CLOSED, [listed(LISTED)], "open"],
  ["the list, when only another address is open", OPEN, [listed(NONE)], "devices"],
  ["another window opens it", CLOSED, [answered(CLOSED), listed(LISTED)], "open"],
  ["another window closes it", OPEN, [answered(OPEN), listed(NONE)], "devices"],
  [
    "opened here, before the list says so",
    CLOSED,
    [listed(NONE), answered(OPEN, NONE), listed(NONE)],
    "open",
  ],
  [
    "a list that came after the question was asked",
    CLOSED,
    [listed(NONE), listed(LISTED), answered(CLOSED, NONE)],
    "open",
  ],
  ["an opening without an answer", CLOSED, [listed(NONE), unanswered], "unanswered"],
  ["the same list again after it", CLOSED, [listed(NONE), unanswered, listed(NONE)], "unanswered"],
  ["a new list after it", CLOSED, [listed(NONE), unanswered, listed(LISTED)], "open"],
  ["a closing without an answer", OPEN, [listed(LISTED), unanswered], "unanswered"],
  [
    "a closing read again as made",
    OPEN,
    [listed(LISTED), unanswered, answered(CLOSED, LISTED)],
    "devices",
  ],
  [
    "a change of address without an answer, opened since the editor was loaded",
    CLOSED,
    [answered(OPEN), unanswered],
    "unanswered",
  ],
  ["that change read again", CLOSED, [answered(OPEN), unanswered, answered(OPEN)], "open"],
  ["the connection lost while closed", CLOSED, [answered(CLOSED), lost], "lost"],
  ["the connection lost while open", OPEN, [answered(OPEN), lost], "lost"],
  ["lost before anything was read", CLOSED, [lost], "lost"],
  ["lost with an answer", CLOSED, [unanswered, lost], "unanswered"],
  ["back, and read", CLOSED, [answered(CLOSED), lost, answered(OPEN)], "open"],
  ["back, and nothing changed", CLOSED, [answered(CLOSED), lost, answered(CLOSED)], "devices"],
  ["back, with a new list", CLOSED, [listed(NONE), lost, listed(LISTED)], "open"],
  ["back, but not read", CLOSED, [answered(CLOSED), lost, unanswered], "unanswered"],
  ["a server that cannot open one", undefined, [answered(undefined), lost], null],
])("says of an address only what the server said last: %s", (_, internet, news, expected) => {
  const known = news.reduce<AddressKnown>((now, each) => learnAddress(ID, now, each), {
    internet,
    list: null,
    doubt: null,
  });
  expect(internetStanding({ known, door: LISTED, takesCalls: true, showsUnsigned: false })).toBe(
    expected,
  );
});
