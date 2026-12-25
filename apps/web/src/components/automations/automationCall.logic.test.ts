import type { AutomationCall, ServerAuthPolicy } from "@yunoo/contracts";
import { expect, it } from "vite-plus/test";

import {
  callInfoName,
  callPaths,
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
