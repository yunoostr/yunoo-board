import {
  type Automation,
  type AutomationCallWait,
  type AutomationGraph,
  AutomationGraphError,
  AutomationId,
  type AutomationInternet,
  type AutomationInternetDoor,
  AutomationInternetError,
  type AutomationListResult,
  AuthAccessWriteScope,
  type EnvironmentId,
} from "@yunoo/contracts";
import type {
  EnvironmentConnectionPhase,
  EnvironmentPresentation,
} from "@yunoo/client-runtime/connection";
import * as Cause from "effect/Cause";
import type * as Schema from "effect/Schema";
import { AsyncResult, Atom } from "effect/reactivity";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import {
  completeConfirmDialogClose,
  readConfirmDialogState,
  respondToConfirmDialog,
  subscribeConfirmDialogHost,
} from "../../confirmDialog";

const CALLED: AutomationGraph = {
  trigger: { type: "webhook" },
  steps: [{ id: "tell", title: "", type: "notify", message: [{ text: "Paid" }] }],
  links: [{ from: "trigger", to: "tell" }],
};

const server = vi.hoisted(() => ({
  graph: null as AutomationGraph | null,
  published: null as AutomationGraph | null,
  enabled: false,
  heldStarts: 0,
  pausedByPerson: false,
  mayWrite: true,
  /** Whether this device may open an address to the Internet. */
  mayOpen: true,
  /** Who may call it; absent from an older server. */
  internet: undefined as AutomationInternet | undefined,
  door: null as AutomationInternetDoor | null,
  /** Why the next opening or closing is refused, or that its answer is lost, made or not. */
  internetFails: null as
    | { readonly problem: string; readonly organization?: string }
    | "lost"
    | "notMade"
    | null,
  internetAsked: [] as Array<object>,
  /** Another automation's address, open too. */
  isOtherOpen: false,
  /** The connection is lost: nothing is heard until the next one. */
  isCut: false,
  /** Only goes up, as in the app, from one test to the next too. */
  connections: 1,
  /** How the app stands with the machine; null for the one it runs on, which is always there. */
  phase: null as EnvironmentConnectionPhase | null,
  heard: null as AutomationInternetDoor | null,
  /** What the door's subscription last brought: the same thing said again is no news. */
  hear() {
    const { door, internet } = this;
    if (this.isCut) return this.heard;
    const now = door && {
      ...door,
      addresses: [
        ...(internet?.isOpen === true ? [{ id: "a1", ...internet }] : []),
        ...(this.isOtherOpen ? [{ id: "a2", allowsUnsigned: false }] : []),
      ],
    };
    if (JSON.stringify(now) !== JSON.stringify(this.heard)) {
      this.heard = now as AutomationInternetDoor | null;
    }
    return this.heard;
  },
  tokens: 1,
  /** How the next change of address goes wrong: before it is made, or once it is. */
  changeLost: null as "before" | "after" | null,
  readsFail: false,
  hooksRead: 0,
  key: null as string | null,
  /** What waiting for a call says; null before the server answers. */
  wait: null as AutomationCallWait | null,
  waits: 0,
  waitFails: false,
  example: null as Schema.Json,
  kept: [] as Array<string>,
  copied: [] as Array<string>,
  version: 0,
  listeners: new Set<() => void>(),
  set(change: () => void) {
    change();
    this.version += 1;
    for (const listener of this.listeners) listener();
  },
}));

const automation = (): Automation => ({
  id: AutomationId.make("a1"),
  name: "Paiement échoué",
  enabled: server.enabled,
  publishedVersion: server.published === null ? null : 1,
  createdAt: "2026-12-20T09:00:00.000Z",
  updatedAt: "2026-12-20T09:00:00.000Z",
  draft: {
    graph: server.graph ?? CALLED,
    revision: 1,
    updatedAt: "2026-12-20T09:00:00.000Z",
    problems: [],
  },
  published: server.published,
  services: {},
  ...(server.internet === undefined ? {} : { internet: server.internet }),
});
const hook = () => ({
  path: `/api/hooks/auto-a1/not-a-real-address-${server.tokens}`,
  hasKey: server.key !== null,
  ...(server.internet === undefined ? {} : { internet: server.internet }),
});

vi.mock(import("~/state/environments"), async (original) => ({
  ...(await original()),
  useConnectedEnvironmentIds: () => ["mac" as EnvironmentId],
  useEnvironmentHttpBaseUrl: () => "https://home.example/",
}));
vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScopeDenied: (_environmentId, scope) =>
    !(scope === AuthAccessWriteScope ? server.mayOpen : server.mayWrite),
}));
vi.mock(import("~/state/presentation"), async (original) => {
  const { useSyncExternalStore } = await import("react");
  const subscribe = (listener: () => void) => {
    server.listeners.add(listener);
    return () => server.listeners.delete(listener);
  };
  return {
    ...(await original()),
    useEnvironmentPresentation: () => {
      const phase = useSyncExternalStore(subscribe, () => server.phase);
      const presentation = {
        entry: { target: { label: "Studio" } },
        connection: { phase, error: null, traceId: null },
        serverConfig: null,
        refusedRouteIds: [],
      };
      return {
        isReady: true,
        presentation: phase === null ? null : (presentation as object as EnvironmentPresentation),
      };
    },
  };
});
vi.mock(import("~/state/bots"), async (original) => ({
  ...(await original()),
  useBotsOf: (environmentId) => ({ environmentId, bots: [], loaded: true }),
  useBotLayouts: () => [],
}));
vi.mock(import("~/hooks/useCopyToClipboard"), async (original) => ({
  ...(await original()),
  useCopyToClipboard: () => ({
    copyToClipboard: (value: string) => void server.copied.push(value),
    copyPngToClipboard: () => {},
    isCopied: false,
  }),
}));

vi.mock(import("~/state/query"), async (original) => {
  const real = await original();
  const { useSyncExternalStore } = await import("react");
  const subscribe = (listener: () => void) => {
    server.listeners.add(listener);
    return () => server.listeners.delete(listener);
  };
  const answer = (data: object | null, refresh = () => server.set(() => {})) => ({
    data: data as never,
    dataUpdatedAt: 0,
    error: null,
    failure: null,
    isPending: false,
    isSuccess: data !== null,
    refresh,
  });
  /** What the server says at this `version` of it; null for a query it does not stand in for. */
  const answerTo = (label: string, _version: number) => {
    if (label.includes("automations:wait-for-call")) {
      const refresh = () =>
        server.set(() => {
          server.waits += 1;
          server.waitFails = false;
          server.wait = { kind: "waiting", until: "2026-12-24T15:44:00.000Z" };
        });
      return { ...answer(server.wait, refresh), error: server.waitFails ? "closed" : null };
    }
    if (label.includes("automations:internet-door")) return answer(server.hear());
    if (label.includes("automations:examples")) {
      return answer({ results: server.example === null ? {} : { trigger: server.example } });
    }
    if (label.includes("automations:list")) {
      return answer({
        automations: [
          {
            ...automation(),
            problems: [],
            heldStarts: server.heldStarts,
            pausedByPerson: server.pausedByPerson,
          },
        ],
        services: {},
      } as object as AutomationListResult);
    }
    return null;
  };
  const useEnvironmentQuery: typeof real.useEnvironmentQuery = (atom, resolve) => {
    const version = useSyncExternalStore(subscribe, () => server.version);
    const answered = answerTo(String(atom?.label?.[0] ?? ""), version);
    const view = real.useEnvironmentQuery(answered === null ? atom : null, resolve);
    return answered ?? view;
  };
  return { ...real, useEnvironmentQuery };
});

vi.mock(import("~/connection/catalog"), async (original) => {
  const { environmentCatalog } = await original();
  const connections = Atom.make((get) => {
    const listener = () => get.setSelf(server.connections);
    server.listeners.add(listener);
    get.addFinalizer(() => server.listeners.delete(listener));
    return server.connections;
  });
  return {
    environmentCatalog: { ...environmentCatalog, sessionGenerationAtom: () => connections },
  };
});

vi.mock("~/state/use-atom-command", () => {
  const run =
    (label: string) =>
    async (call: {
      readonly input: {
        readonly graph?: AutomationGraph;
        readonly key?: string | null;
        readonly callId?: string;
        readonly isOpen?: boolean;
        readonly allowsUnsigned?: boolean;
      };
    }) => {
      const { input } = call;
      switch (label.split(":").at(-1)) {
        case "read":
          return AsyncResult.success(automation());
        case "update-draft":
          server.graph = input.graph ?? server.graph;
          return AsyncResult.success(automation());
        case "hook":
          server.hooksRead += 1;
          if (server.readsFail) return AsyncResult.failure(Cause.die("closed"));
          return AsyncResult.success(hook());
        case "rotate-hook":
          if (server.changeLost !== "before") server.tokens += 1;
          if (server.changeLost !== null) return AsyncResult.failure(Cause.die("closed"));
          return AsyncResult.success(hook());
        case "set-hook-internet": {
          server.internetAsked.push(input);
          const fails = server.internetFails;
          if (fails === "notMade") return AsyncResult.failure(Cause.die("closed"));
          if (fails !== null && fails !== "lost") {
            return AsyncResult.failure(Cause.fail(new AutomationInternetError(fails)));
          }
          server.set(() => {
            server.internet = {
              isOpen: input.isOpen === true,
              allowsUnsigned: input.allowsUnsigned === true,
            };
          });
          if (fails === "lost") return AsyncResult.failure(Cause.die("closed"));
          return AsyncResult.success(hook());
        }
        case "set-hook-key":
          server.key = input.key ?? null;
          return AsyncResult.success(hook());
        case "keep-example":
          server.kept.push(input.callId ?? "");
          if (server.wait?.kind === "received") server.example = server.wait.call;
          return AsyncResult.success(undefined);
        case "publish":
          if (
            server.graph?.trigger?.type === "webhook" &&
            server.graph.trigger.verifySignature === true &&
            server.key === null
          ) {
            return AsyncResult.failure(
              Cause.fail(
                new AutomationGraphError({
                  problems: [{ code: "missingKey", step: "trigger", detail: "key", message: "" }],
                }),
              ),
            );
          }
          server.published = server.graph;
          return AsyncResult.success(automation());
        case "set-enabled":
          server.enabled = true;
          return AsyncResult.success(automation());
        default:
          throw new Error(label);
      }
    };
  return { useAtomCommand: ({ label }: { readonly label: string }) => run(label) };
});

import { AutomationEditor } from "./AutomationEditor";

const freshServer = (graph: AutomationGraph = CALLED) =>
  Object.assign(server, {
    graph,
    published: null,
    enabled: false,
    heldStarts: 0,
    pausedByPerson: false,
    mayWrite: true,
    mayOpen: true,
    internet: undefined,
    door: null,
    internetFails: null,
    internetAsked: [],
    isOtherOpen: false,
    isCut: false,
    phase: null,
    heard: null,
    tokens: 1,
    changeLost: null,
    readsFail: false,
    hooksRead: 0,
    key: null,
    wait: null,
    waits: 0,
    waitFails: false,
    example: null,
    kept: [],
    copied: [],
  });
function RoutedEditor() {
  const [showHistory, setShowHistory] = useState(false);
  return (
    <AutomationEditor
      environmentId={"mac" as EnvironmentId}
      automationId="a1"
      showHistory={showHistory}
      onHistory={setShowHistory}
    />
  );
}
const editor = <RoutedEditor />;
const openTrigger = () =>
  userEvent.click(page.getByRole("button", { name: /^When a service calls it/ }));
const received = (
  over: Partial<Extract<AutomationCallWait, { readonly kind: "received" }>> = {},
): AutomationCallWait => ({
  kind: "received",
  call: {
    receivedAt: "2026-12-24T15:42:00.000Z",
    method: "POST",
    query: {},
    headers: {},
    body: { amount: "129 €", customer: { name: "Léa Martin" } },
  },
  signature: "notChecked",
  outcome: "shown",
  callId: "c1",
  ...over,
});

it("gives the address to copy, and never writes it whole on the page", async () => {
  freshServer({ trigger: null, steps: [], links: [] });
  await using screen = await render(editor);
  await userEvent.click(screen.getByRole("combobox", { name: "What starts it" }));
  await userEvent.click(page.getByRole("option", { name: "When a service calls it" }));
  await expect.element(screen.getByText("https://home.example/…ss-1")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Copy" }));
  expect(server.copied).toEqual(["https://home.example/api/hooks/auto-a1/not-a-real-address-1"]);
  expect(document.documentElement.outerHTML).not.toContain("not-a-real-address");
});

it("a call kept as the example fills the list of infos to insert", async () => {
  freshServer();
  await using screen = await render(editor);
  await userEvent.click(screen.getByRole("button", { name: /^Notify me/ }));
  await userEvent.click(screen.getByRole("button", { name: "Insert an info" }));
  await expect.element(page.getByText(/^Keep a call as the example/)).toBeVisible();
  await userEvent.keyboard("{Escape}");

  await openTrigger();
  await userEvent.click(screen.getByRole("button", { name: "Wait for a call" }));
  await expect.element(screen.getByText(/^Waiting for a call/)).toBeVisible();
  server.set(() => (server.wait = received()));
  await expect.element(screen.getByText(/^Call received at/)).toBeVisible();
  await expect.element(screen.getByText("Léa Martin")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Keep as the example" }));
  await expect.element(screen.getByText(/^Kept as the example/)).toBeVisible();
  expect(server.kept).toEqual(["c1"]);

  await userEvent.click(screen.getByRole("button", { name: /^Notify me/ }));
  await userEvent.click(screen.getByRole("button", { name: "Insert an info" }));
  await userEvent.click(page.getByRole("button", { name: /^Customer › Name/ }));
  const ref = { step: "trigger", path: ["body", "customer", "name"] };
  await vi.waitFor(() =>
    expect(JSON.stringify(server.graph?.steps[0])).toContain(JSON.stringify({ ref })),
  );
});

it.each([
  ["on", { published: CALLED, enabled: true }, /The automation is on, so the call starts it too/],
  [
    "on with starts still waiting",
    { published: CALLED, enabled: true, heldStarts: 3 },
    /still has starts waiting, so the call waits behind them/,
  ],
  ["paused", { published: CALLED, enabled: false }, /shows here, and starts nothing/],
  ["never turned on", {}, /shows here, and starts nothing/],
  [
    "on with another start",
    { published: { ...CALLED, trigger: { type: "manual" as const } }, enabled: true },
    /shows here, and starts nothing/,
  ],
  [
    "paused for starting too often",
    { published: CALLED, enabled: false, heldStarts: 3 },
    /paused, so the call waits with the others/,
  ],
  [
    "paused by a person while some wait",
    { published: CALLED, enabled: false, heldStarts: 3, pausedByPerson: true },
    /shows here, and starts nothing/,
  ],
])("says before a try what a call does: %s", async (_, state, said) => {
  freshServer();
  Object.assign(server, state);
  await using screen = await render(editor);
  await openTrigger();
  await expect.element(screen.getByText(said)).toBeVisible();
});

it.each([
  ["on", true, /^This call waits behind the others, and starts the automation in its turn/],
  ["paused", false, /^The automation is paused: this call waits with the others/],
])("says where a call that waits stands: %s", async (_, enabled, said) => {
  freshServer();
  Object.assign(server, { published: CALLED, enabled, heldStarts: 3 });
  await using screen = await render(editor);
  await openTrigger();
  await userEvent.click(screen.getByRole("button", { name: "Wait for a call" }));
  server.set(() => (server.wait = received({ outcome: "held" })));
  await expect.element(screen.getByText(said)).toBeVisible();
});

it("a call signed wrong is refused, and cannot be kept", async () => {
  freshServer();
  await using screen = await render(editor);
  await openTrigger();
  await userEvent.click(screen.getByRole("button", { name: "Wait for a call" }));
  const { callId: _, ...call } = received({ signature: "invalid", outcome: "refused" }) as Extract<
    AutomationCallWait,
    { readonly kind: "received" }
  >;
  server.set(() => (server.wait = call));
  await expect.element(screen.getByText("Wrong signature")).toBeVisible();
  await expect.element(screen.getByText(/^Refused: its signature/)).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Keep as the example" }))
    .not.toBeInTheDocument();
  await expect.element(screen.getByText(/^This call is too big/)).not.toBeInTheDocument();
});

it("says that no call came or that it no longer listens, and waits again", async () => {
  freshServer();
  await using screen = await render(editor);
  await openTrigger();
  await userEvent.click(screen.getByRole("button", { name: "Wait for a call" }));
  server.set(() => (server.wait = { kind: "ended" }));
  await expect.element(screen.getByText(/^No call came in two minutes/)).toBeVisible();
  server.set(() => (server.waitFails = true));
  await expect.element(screen.getByText(/^Yunoo no longer listens/)).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Wait for another call" }));
  expect(server.waits).toBe(1);
  await expect.element(screen.getByText(/^Waiting for a call/)).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Stop waiting" }));
  await expect.element(screen.getByRole("button", { name: "Wait for a call" })).toBeVisible();
});

it("turned on without a key, says which one it needs and where to put it", async () => {
  freshServer({ ...CALLED, trigger: { type: "webhook", verifySignature: true } });
  await using screen = await render(editor);
  await openTrigger();
  await expect.element(screen.getByLabelText("Secret key")).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Turn on" }));
  await expect
    .element(screen.getByRole("alert"))
    .toHaveTextContent(
      "When a service calls it: Checking the signature of calls needs the secret key of your service.",
    );
  await userEvent.fill(screen.getByLabelText("Secret key"), "whsec_short-key");
  await userEvent.click(screen.getByRole("button", { name: "Save the key" }));
  await expect.element(screen.getByText(/needs at least 16 characters/)).toBeVisible();
  expect(server.key).toBeNull();
  await userEvent.fill(screen.getByLabelText("Secret key"), "not-a-real-key-1");
  await userEvent.click(screen.getByRole("button", { name: "Save the key" }));
  await expect.element(screen.getByText(/^The key is saved/)).toBeVisible();
  await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
  expect(server.key).toBe("not-a-real-key-1");
  expect(document.documentElement.outerHTML).not.toContain("not-a-real-key-1");
  await userEvent.click(screen.getByRole("button", { name: "Turn on" }));
  await expect.element(screen.getByRole("button", { name: "Active" })).toBeVisible();
});

it("changes the address only once confirmed, then copies the new one", async () => {
  freshServer();
  const asked: Array<string> = [];
  const answers = [false, true];
  const unsubscribe = subscribeConfirmDialogHost(() => {
    const state = readConfirmDialogState();
    if (state.status === "confirming") {
      asked.push(state.message);
      queueMicrotask(() => respondToConfirmDialog(answers.shift() ?? false));
    } else if (state.status === "closing") queueMicrotask(completeConfirmDialogClose);
  });
  using _host = { [Symbol.dispose]: unsubscribe };
  await using screen = await render(editor);
  await openTrigger();
  await userEvent.click(screen.getByRole("button", { name: "Advanced options" }));
  const change = screen.getByRole("button", { name: "Change the address" });
  await userEvent.click(change);
  await vi.waitFor(() => expect(asked).toHaveLength(1));
  expect(asked[0]).toContain("The old one stops working at once.");
  expect(server.tokens).toBe(1);
  await userEvent.click(change);
  await expect.element(screen.getByText(/^The address has changed/)).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Copy" }));
  expect(server.copied).toEqual(["https://home.example/api/hooks/auto-a1/not-a-real-address-2"]);
});

it("a device that may only look does not ask for the address", async () => {
  freshServer();
  server.mayWrite = false;
  await using screen = await render(editor);
  await openTrigger();
  await expect.element(screen.getByText(/^This device cannot see the address/)).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Copy" })).not.toBeInTheDocument();
  expect(server.hooksRead).toBe(0);
});

const confirming = () => {
  const unsubscribe = subscribeConfirmDialogHost(() => {
    const state = readConfirmDialogState();
    if (state.status === "confirming") queueMicrotask(() => respondToConfirmDialog(true));
    else if (state.status === "closing") queueMicrotask(completeConfirmDialogClose);
  });
  return { [Symbol.dispose]: unsubscribe };
};

it.each([
  ["was not made", "before" as const, /the old one still works/, 1],
  ["was made", "after" as const, /^The address has changed/, 2],
])(
  "a change of address whose answer is lost is read again: it %s",
  async (_, lost, said, token) => {
    freshServer();
    using _host = confirming();
    await using screen = await render(editor);
    await openTrigger();
    await userEvent.click(screen.getByRole("button", { name: "Advanced options" }));
    server.changeLost = lost;
    await userEvent.click(screen.getByRole("button", { name: "Change the address" }));
    await expect.element(screen.getByText(said)).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Copy" }));
    expect(server.copied).toEqual([
      `https://home.example/api/hooks/auto-a1/not-a-real-address-${token}`,
    ]);
  },
);

it("never says the old address works while it cannot tell, and settles it once read", async () => {
  freshServer();
  using _host = confirming();
  await using screen = await render(editor);
  await openTrigger();
  await userEvent.click(screen.getByRole("button", { name: "Advanced options" }));
  server.changeLost = "after";
  server.readsFail = true;
  await userEvent.click(screen.getByRole("button", { name: "Change the address" }));
  await expect.element(screen.getByText(/the address may have changed/)).toBeVisible();
  await expect.element(screen.getByText(/the old one still works/)).not.toBeInTheDocument();
  await expect.element(screen.getByRole("button", { name: "Copy" })).not.toBeInTheDocument();
  server.readsFail = false;
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  await expect.element(screen.getByText(/^The address has changed/)).toBeVisible();
});

it("says that signatures are checked only once the changes are applied", async () => {
  freshServer();
  Object.assign(server, { published: CALLED, enabled: true });
  await using screen = await render(editor);
  await openTrigger();
  await userEvent.click(screen.getByRole("button", { name: "Advanced options" }));
  const later = screen.getByText("Until you apply your changes, calls are not checked.");
  await expect.element(later).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("switch", { name: "Check the signature of calls" }));
  await expect.element(later).toBeVisible();
});

it("an info cut and pasted keeps its exact path, even with a dot in a name", async () => {
  const ref = { step: "trigger", path: ["body", "customer.name"] };
  freshServer({ ...CALLED, steps: [{ ...CALLED.steps[0]!, message: [{ ref }] } as never] });
  await using screen = await render(editor);
  await userEvent.click(screen.getByRole("button", { name: /^Notify me/ }));
  const message = screen.getByRole("textbox", { name: "The message" });
  await expect.element(message).toHaveTextContent("Customer.name");
  await userEvent.click(message);
  await userEvent.keyboard("{ControlOrMeta>}a{/ControlOrMeta}");
  await userEvent.cut();
  await vi.waitFor(() => expect(JSON.stringify(server.graph?.steps[0])).not.toContain("ref"));
  await userEvent.paste();
  await vi.waitFor(() =>
    expect(JSON.stringify(server.graph?.steps[0])).toContain(JSON.stringify({ ref })),
  );
});

it("sends to the history for a call refused for another reason", async () => {
  freshServer();
  await using screen = await render(editor);
  await openTrigger();
  await userEvent.click(screen.getByRole("button", { name: "Wait for a call" }));
  server.set(() => (server.wait = received({ outcome: "refused" })));
  await expect.element(screen.getByText("Refused: the history says why.")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "See the history" }));
  await expect.element(screen.getByRole("complementary", { name: "History" })).toBeVisible();
});

const SIGNED: AutomationGraph = { ...CALLED, trigger: { type: "webhook", verifySignature: true } };
const PRIVATE: AutomationInternet = { isOpen: false, allowsUnsigned: false };
const OPENED: AutomationInternet = { isOpen: true, allowsUnsigned: false };
const REACHED: AutomationInternetDoor = {
  state: "open",
  origin: "https://box.tail1234.ts.net:8443",
};
/** An automation that is on, with the address `internet` says. */
const running = (graph: AutomationGraph, internet: AutomationInternet | undefined) => {
  freshServer(graph);
  Object.assign(server, { published: graph, enabled: true, key: "k", internet });
};
const says = (text: string | RegExp) => expect.element(page.getByText(text)).toBeVisible();
const never = (text: string | RegExp) =>
  expect.element(page.getByText(text)).not.toBeInTheDocument();
const openButton = () => page.getByRole("button", { name: "Open to the Internet" });
/** The button of the dialog, which has the name of the one that opened it. */
const goAhead = () =>
  page.getByRole("dialog").getByRole("button", { name: "Open to the Internet" });

it("opens an address only once told what becomes public, and gives it once it is reached", async () => {
  running(SIGNED, PRIVATE);
  await using screen = await render(editor);
  await openTrigger();
  await says(/^Your devices only/);
  await userEvent.click(openButton());
  await says(/only calls signed by your service start the automation/);
  await says("Only this address is opened, not the rest of Yunoo.");
  await says(/^The name of the machine becomes public/);
  await expect.element(page.getByRole("checkbox")).not.toBeInTheDocument();
  expect(server.internetAsked).toEqual([]);
  await userEvent.click(page.getByRole("button", { name: "Cancel" }));
  expect(server.internetAsked).toEqual([]);
  await userEvent.click(openButton());
  await userEvent.click(goAhead());
  await vi.waitFor(() => expect(server.internetAsked).toEqual([{ id: "a1", isOpen: true }]));
  await says(/Whether it can be reached is not known/);
  server.set(() => (server.door = { state: "opening" }));
  await says("Opening to the Internet…");
  await userEvent.click(screen.getByRole("button", { name: "Copy" }));
  server.set(() => (server.door = REACHED));
  await says("This is its address on the Internet: give it to your service.");
  await says(/receives nothing while it sleeps or is off/);
  await userEvent.click(screen.getByRole("button", { name: "Copy" }));
  const path = "/api/hooks/auto-a1/not-a-real-address-1";
  expect(server.copied).toEqual([`https://home.example${path}`, `${REACHED.origin}${path}`]);
  expect(document.documentElement.outerHTML).not.toContain("not-a-real-address");
});

it("asks apart for calls without a signature, never agreed to in advance", async () => {
  running(CALLED, PRIVATE);
  await using _screen = await render(editor);
  await openTrigger();
  await userEvent.click(openButton());
  await says(/whoever learns it can start the automation/);
  const agrees = page.getByRole("checkbox");
  await expect.element(agrees).not.toBeChecked();
  await expect.element(goAhead()).toBeDisabled();
  await userEvent.click(agrees);
  await userEvent.click(goAhead());
  await vi.waitFor(() =>
    expect(server.internetAsked).toEqual([{ id: "a1", isOpen: true, allowsUnsigned: true }]),
  );
  server.set(() => (server.door = REACHED));
  await says(/Whoever knows the address can start the automation/);
});

it("asks for the agreement when what runs changed meanwhile, and says a lost answer is one", async () => {
  running(SIGNED, PRIVATE);
  server.internetFails = { problem: "needsSignature" };
  await using _screen = await render(editor);
  await openTrigger();
  await userEvent.click(openButton());
  await userEvent.click(goAhead());
  await expect.element(page.getByRole("checkbox")).not.toBeChecked();
  await expect.element(goAhead()).toBeDisabled();
  // Made, though its answer never came: read again, it is open.
  server.internetFails = "lost";
  await userEvent.click(page.getByRole("checkbox"));
  await userEvent.click(goAhead());
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  await expect.element(page.getByRole("button", { name: "Close to the Internet" })).toBeVisible();
});

it.each([
  ["tailscaleMissing", /which .* does not have\. Install it there/],
  ["tailscaleStopped", /stopped or signed out/],
  ["tailscaleTooOld", /version 1\.102 or newer/],
  ["httpsOff", /turn on MagicDNS and HTTPS certificates/],
  ["funnelNotAllowed", /does not let .* open an address/],
  ["notPermitted", /does not take orders from Yunoo/],
  ["portsTaken", /Free one of them there/],
  ["portLost", /took the port of this address/],
  ["alreadyPublic", /is already open to the Internet, through Tailscale/],
  ["startsOnNoCall", /does not start on a call yet/],
  ["blockedByPolicy", /^Acme does not allow it/],
  ["fromANewerServer", "The address could not be opened to the Internet."],
])("says what keeps it closed and what to do: %s", async (problem, said) => {
  running(SIGNED, PRIVATE);
  server.internetFails = { problem, organization: "Acme" };
  await using _screen = await render(editor);
  await openTrigger();
  await never(/Tailscale/);
  await userEvent.click(openButton());
  await never(/Tailscale/);
  await userEvent.click(goAhead());
  await says(said);
  await userEvent.click(page.getByRole("button", { name: "Cancel" }));
  await never(said);
});

it("opened but out of reach, says why and does not give its address as public", async () => {
  running(SIGNED, OPENED);
  server.door = { ...REACHED, state: "blocked", problem: "tailscaleStopped" };
  await using screen = await render(editor);
  await openTrigger();
  await says("You opened it to the Internet, but it cannot be reached.");
  await says(/stopped or signed out/);
  await says(/^This one is for your devices/);
  await userEvent.click(screen.getByRole("button", { name: "Copy" }));
  expect(server.copied[0]).toMatch(/^https:\/\/home\.example\//);
});

it("closes once confirmed, and never says it is closed when it may not be", async () => {
  running(SIGNED, OPENED);
  server.door = REACHED;
  server.internetFails = { problem: "failed" };
  using _host = confirming();
  await using _screen = await render(editor);
  await openTrigger();
  const close = page.getByRole("button", { name: "Close to the Internet" });
  await userEvent.click(close);
  await says(/^It could not be closed: it is still open/);
  server.internetFails = null;
  await userEvent.click(close);
  await says(/^Your devices only/);
  await never(/^It could not be closed/);
  // Opened again elsewhere, it says nothing of a closing that is long past.
  server.set(() => (server.internet = OPENED));
  await says(/^Open to the Internet\. Only calls signed/);
  await never(/^It could not be closed/);
});

const lose = (fails: "lost" | "notMade") =>
  server.set(() => Object.assign(server, { isCut: true, readsFail: true, internetFails: fails }));
const connectAgain = () =>
  server.set(() => {
    Object.assign(server, { isCut: false, readsFail: false, internetFails: null });
    server.connections += 1;
  });
const MAY_BE_OPEN = "No answer came: this address may be open to the Internet.";

it.each([
  ["was made", "lost" as const, /^Open to the Internet\. Only calls signed/],
  ["was not made", "notMade" as const, /^Your devices only/],
])(
  "an opening whose answer is lost with the connection may be open, until it is back: it %s",
  async (_, fails, then) => {
    running(SIGNED, PRIVATE);
    server.door = { state: "closed" };
    await using _screen = await render(editor);
    await openTrigger();
    await userEvent.click(openButton());
    lose(fails);
    await userEvent.click(goAhead());
    await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
    await says(MAY_BE_OPEN);
    await never(/^Your devices only/);
    const read = server.hooksRead;
    await userEvent.click(page.getByRole("button", { name: "Check again" }));
    await vi.waitFor(() => expect(server.hooksRead).toBe(read + 1));
    await says(MAY_BE_OPEN);
    // Nor does the panel forget it once closed.
    await userEvent.click(page.getByRole("button", { name: /^Notify me/ }));
    await never(MAY_BE_OPEN);
    await openTrigger();
    await says(MAY_BE_OPEN);
    if (fails === "lost") server.door = REACHED;
    connectAgain();
    await says(then);
    await never(MAY_BE_OPEN);
  },
);

const cut = (phase: EnvironmentConnectionPhase) =>
  server.set(() => Object.assign(server, { isCut: true, readsFail: true, phase }));
const comeBack = (change: object = {}) =>
  server.set(() => {
    Object.assign(server, { isCut: false, readsFail: false, phase: "connected", ...change });
    server.connections += 1;
  });
const NOT_KNOWN =
  "No connection to Studio: whether this address is open to the Internet is not known.";
const IS_OPEN = /^Open to the Internet\. Only calls signed/;
const IS_CLOSED = /^Your devices only/;

it.each([
  ["closed, then opened elsewhere", PRIVATE, OPENED, IS_CLOSED, IS_OPEN],
  ["open, then closed elsewhere", OPENED, PRIVATE, IS_OPEN, IS_CLOSED],
  ["closed, and still so", PRIVATE, PRIVATE, IS_CLOSED, IS_CLOSED],
])(
  "claims nothing of an address while its machine is out of reach: %s",
  async (_, before, after, saidBefore, saidAfter) => {
    running(SIGNED, before);
    Object.assign(server, { phase: "connected", door: REACHED });
    await using _screen = await render(editor);
    await openTrigger();
    await says(saidBefore);
    cut("reconnecting");
    await says(NOT_KNOWN);
    await never(saidBefore);
    await never(/receives nothing while it sleeps/);
    await never(/Its address on the Internet/);
    await expect
      .element(page.getByRole("button", { name: /to the Internet$|^Check again$/ }))
      .not.toBeInTheDocument();
    comeBack({ internet: after });
    await says(saidAfter);
    await never(NOT_KNOWN);
  },
);

it("a device that may only look claims nothing either while the machine is out of reach", async () => {
  running(SIGNED, PRIVATE);
  Object.assign(server, { mayWrite: false, phase: "connected", door: REACHED });
  await using _screen = await render(editor);
  await openTrigger();
  await says(IS_CLOSED);
  cut("offline");
  await says(NOT_KNOWN);
  comeBack({ internet: OPENED });
  await says(IS_OPEN);
});

it("a short cut changes nothing on the screen", async () => {
  running(SIGNED, PRIVATE);
  Object.assign(server, { phase: "connected", door: REACHED });
  await using _screen = await render(editor);
  await openTrigger();
  await says(IS_CLOSED);
  const said: Array<string> = [];
  const seen = new MutationObserver(() => said.push(document.body.textContent));
  seen.observe(document.body, { childList: true, characterData: true, subtree: true });
  cut("reconnecting");
  await expect.element(openButton()).toBeVisible();
  comeBack();
  await vi.waitFor(() => expect(server.hooksRead).toBe(2));
  await says(IS_CLOSED);
  seen.disconnect();
  expect(said.filter((each) => each.includes(NOT_KNOWN))).toEqual([]);
});

it("the machine is back but the address cannot be read: it may be open", async () => {
  running(SIGNED, PRIVATE);
  Object.assign(server, { phase: "connected", door: REACHED });
  await using _screen = await render(editor);
  await openTrigger();
  await says(IS_CLOSED);
  cut("offline");
  await says(NOT_KNOWN);
  comeBack({ readsFail: true });
  await says(MAY_BE_OPEN);
  server.readsFail = false;
  await userEvent.click(page.getByRole("button", { name: "Check again" }));
  await says(IS_CLOSED);
});

it("an answer lost with the machine keeps saying that the address may be open", async () => {
  running(SIGNED, PRIVATE);
  Object.assign(server, { phase: "connected", door: { state: "closed" } });
  await using _screen = await render(editor);
  await openTrigger();
  await userEvent.click(openButton());
  lose("lost");
  await userEvent.click(goAhead());
  await says(MAY_BE_OPEN);
  cut("offline");
  await expect.element(page.getByRole("button", { name: "Check again" })).toBeVisible();
  await says(MAY_BE_OPEN);
  await never(NOT_KNOWN);
});

it("puts the question away once the machine is out of reach", async () => {
  running(SIGNED, PRIVATE);
  Object.assign(server, { phase: "connected", door: { state: "closed" } });
  await using _screen = await render(editor);
  await openTrigger();
  await userEvent.click(openButton());
  await expect.element(goAhead()).toBeVisible();
  cut("offline");
  await expect.element(page.getByRole("dialog")).not.toBeInTheDocument();
  await says(NOT_KNOWN);
});

it("a change of address without an answer never brings back what the editor was loaded with", async () => {
  running(SIGNED, PRIVATE);
  server.door = REACHED;
  using _host = confirming();
  await using _screen = await render(editor);
  await openTrigger();
  await userEvent.click(openButton());
  await userEvent.click(goAhead());
  await says(IS_OPEN);
  await userEvent.click(page.getByRole("button", { name: /^Notify me/ }));
  await openTrigger();
  await says(IS_OPEN);
  await userEvent.click(page.getByRole("button", { name: "Advanced options" }));
  lose("lost");
  server.changeLost = "after";
  await userEvent.click(page.getByRole("button", { name: "Change the address" }));
  await says(MAY_BE_OPEN);
  await never(IS_CLOSED);
  server.changeLost = null;
  connectAgain();
  await says(IS_OPEN);
});

it("a closing whose answer is lost may still be open, until it is read again", async () => {
  running(SIGNED, OPENED);
  server.door = REACHED;
  using _host = confirming();
  await using _screen = await render(editor);
  await openTrigger();
  lose("lost");
  await userEvent.click(page.getByRole("button", { name: "Close to the Internet" }));
  await says(MAY_BE_OPEN);
  server.readsFail = false;
  await userEvent.click(page.getByRole("button", { name: "Check again" }));
  await says(/^Your devices only/);
  await never(MAY_BE_OPEN);
});

it.each([
  ["alone", false],
  ["while another address is open", true],
])("follows what another window opens and closes, %s", async (_, isOtherOpen) => {
  running(SIGNED, PRIVATE);
  const closed: AutomationInternetDoor = isOtherOpen ? REACHED : { state: "closed" };
  Object.assign(server, { isOtherOpen, door: closed });
  await using _screen = await render(editor);
  await openTrigger();
  await says(/^Your devices only/);
  server.set(() => Object.assign(server, { internet: OPENED, door: REACHED }));
  await says(/^Open to the Internet\. Only calls signed/);
  await says("This is its address on the Internet: give it to your service.");
  server.set(() => Object.assign(server, { internet: PRIVATE, door: closed }));
  await says(/^Your devices only/);
  // The list says it all: the secret address is not read again each time.
  expect(server.hooksRead).toBe(1);
});

it("a device that may only look follows what others open and close", async () => {
  running(SIGNED, OPENED);
  Object.assign(server, { mayWrite: false, isOtherOpen: true, door: { state: "opening" } });
  await using _screen = await render(editor);
  await openTrigger();
  await says("Opening to the Internet…");
  server.set(() => (server.internet = PRIVATE));
  await says(/^Your devices only/);
  server.set(() => Object.assign(server, { internet: OPENED, door: REACHED }));
  await says(/^Open to the Internet\. Only calls signed/);
  expect(server.hooksRead).toBe(0);
});

it("says that calls from the Internet do not come in once the draft waits for unsigned ones", async () => {
  freshServer(CALLED);
  Object.assign(server, { internet: OPENED, door: REACHED });
  server.wait = { kind: "waiting", until: "2026-12-24T15:44:00.000Z" };
  await using screen = await render(editor);
  await openTrigger();
  await says(/^Open to the Internet once the automation is on/);
  await userEvent.click(screen.getByRole("button", { name: "Wait for a call" }));
  await says(/^Calls from the Internet do not come in/);
  await userEvent.click(screen.getByRole("button", { name: "Copy" }));
  expect(server.copied[0]).toMatch(/^https:\/\/home\.example\//);
});

it("a device that may not manage access sees how it stands, and has no button that fails", async () => {
  running(SIGNED, OPENED);
  server.door = REACHED;
  server.mayOpen = false;
  await using _screen = await render(editor);
  await openTrigger();
  await says("Open to the Internet. Only calls signed by your service start the automation.");
  await says(/^This device cannot open it/);
  await expect
    .element(page.getByRole("button", { name: /to the Internet$/ }))
    .not.toBeInTheDocument();
});

it("an older server is offered nothing it cannot do", async () => {
  running(SIGNED, undefined);
  await using _screen = await render(editor);
  await openTrigger();
  await says(/^Any device that can reach/);
  await expect.element(openButton()).not.toBeInTheDocument();
});

it("says before the changes are applied that they close the address", async () => {
  running(SIGNED, OPENED);
  server.door = REACHED;
  const asked: Array<string> = [];
  const unsubscribe = subscribeConfirmDialogHost(() => {
    const state = readConfirmDialogState();
    if (state.status === "confirming") {
      asked.push(state.message);
      queueMicrotask(() => respondToConfirmDialog(false));
    } else if (state.status === "closing") queueMicrotask(completeConfirmDialogClose);
  });
  using _host = { [Symbol.dispose]: unsubscribe };
  await using screen = await render(editor);
  await openTrigger();
  await userEvent.click(screen.getByRole("button", { name: "Advanced options" }));
  await userEvent.click(screen.getByRole("switch", { name: "Check the signature of calls" }));
  await userEvent.click(screen.getByRole("button", { name: /^Apply/ }));
  await vi.waitFor(() => expect(asked).toHaveLength(1));
  expect(asked[0]).toContain(
    "Its address closes to the Internet, because calls are no longer signed",
  );
  expect(server.published).toEqual(SIGNED);
});
