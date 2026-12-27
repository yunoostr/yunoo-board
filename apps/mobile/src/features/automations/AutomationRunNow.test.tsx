import {
  type Automation,
  AutomationConflictError,
  AutomationId,
  AutomationPausedError,
  AutomationRunError,
  AutomationStorageError,
  type AutomationRunNowResult,
  type AutomationSummary,
  type AutomationTryResult,
  EnvironmentId,
} from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

/** What the server gives each method, in its own shape. */
interface Answers {
  readonly read: Automation;
  readonly tryIt: AutomationTryResult;
  readonly runNow: AutomationRunNowResult;
}
type Reply<Method extends keyof Answers> = AsyncResult.AsyncResult<Answers[Method], Error>;
type Server = {
  -readonly [Method in keyof Answers]: () => Reply<Method> | Promise<Reply<Method>>;
};
const { server, stubs } = vi.hoisted(() => ({
  stubs: () => import("./testing/nativeStubs"),
  server: {
    does: {} as Server,
    sent: [] as Array<{ readonly what: string; readonly input: object }>,
    navigate: vi.fn(),
    alert: vi.fn(),
  },
}));

vi.mock("react-native", stubs);
vi.mock("uniwind", stubs);
vi.mock("react-native-safe-area-context", stubs);
vi.mock("../../components/BotFace", stubs);
vi.mock("../../components/ui/AppText", stubs);
vi.mock("../../components/ui/Button", stubs);
vi.mock("../../components/ui/ListRowLayout", stubs);
vi.mock("../../components/ui/ListSection", stubs);
vi.mock("../../components/ui/Sheet", stubs);
vi.mock("../../components/ui/Dialog", () => ({ alert: server.alert }));
vi.mock("@tabler/icons-react-native", () => ({
  IconGitPullRequest: () => null,
  IconInbox: () => null,
  IconSend: () => null,
  IconTicket: () => null,
}));
vi.mock("./AutomationIcon", () => ({
  AutomationIcon: () => null,
  serviceName: (kind: string) => (kind === "linear" ? "Linear" : kind),
  sourceName: (kind: string) => (kind === "linear" ? "Linear" : kind),
}));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ navigate: server.navigate }),
}));
vi.mock("@effect/atom-react", () => ({
  useAtomValue: (atom: string) =>
    atom === "bots"
      ? [
          { environmentId: "mac", bots: [{ id: "juno", name: "Juno" }], fromCache: false },
          { environmentId: "vps", bots: [{ id: "juno", name: "Hugo" }], fromCache: false },
        ]
      : true,
}));
vi.mock("../../state/bot-directory", () => ({ botEnvironmentsAtom: "bots" }));
vi.mock("../../state/entities", () => ({
  useProjects: () => [{ environmentId: "mac", id: "shop", title: "Shop" }],
}));
vi.mock("../../state/automations", () => ({
  automationEnvironment: {
    read: { name: "read" },
    tryIt: { name: "tryIt" },
    runNow: { name: "runNow", permissionAtom: () => "may" },
  },
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand:
    ({ name }: { readonly name: keyof Answers }) =>
    async ({ input }: { readonly input: object }) => {
      server.sent.push({ what: name, input });
      return server.does[name]();
    },
}));

import { runDoubts } from "./automationRunDoubt";
import { AutomationRunNow } from "./AutomationRunNow";

const AT = "2026-12-26T09:00:00.000Z";
const ID = AutomationId.make("a-1");
type Graph = Automation["draft"]["graph"];
const URL = "https://linear.app/v/issue/VEL-50";
const onTrigger = [{ ref: { step: "trigger", path: ["url"] } }] as const;
const GRAPH: Graph = {
  trigger: { type: "issueOpened", project: "shop" },
  steps: [
    {
      id: "say",
      title: "",
      type: "issue",
      action: "comment",
      project: "shop",
      issue: onTrigger,
      body: [{ text: "Thanks, we look at it." }],
    },
    { id: "ok", title: "Close it?", type: "approval", question: [{ text: "Close it?" }] },
    { id: "tell", title: "", type: "notify", message: [{ text: "Closed." }] },
  ],
  links: [
    { from: "trigger", to: "say" },
    { from: "say", to: "ok" },
    { from: "ok", to: "tell", branch: "yes" },
  ],
};
/** As `automations.get` gives it. */
const single = (over: Partial<Automation> = {}): Automation => ({
  id: ID,
  name: "Sort issues",
  enabled: true,
  publishedVersion: 4,
  createdAt: AT,
  updatedAt: AT,
  draft: { graph: GRAPH, revision: 7, updatedAt: AT, problems: [] },
  published: GRAPH,
  ...over,
});
const summary: AutomationSummary = {
  id: ID,
  name: "Sort issues",
  enabled: true,
  publishedVersion: 4,
  createdAt: AT,
  updatedAt: AT,
  trigger: "issueOpened",
  triggerService: "linear",
  lastRun: null,
};
const item = { name: "VEL-50", title: "Empty export", url: URL };
const trial = (tryId: string, over: Partial<AutomationTryResult> = {}): AutomationTryResult => ({
  on: item.name,
  url: URL,
  items: [item],
  steps: [
    { step: "say", outcome: "held", text: "Thanks, we look at it.", on: item },
    { step: "ok", outcome: "held", text: "Close it?" },
    { step: "tell", outcome: "held", text: "Closed." },
  ],
  tryId,
  ...over,
});

const ok = AsyncResult.success;
const refused = (error: Error) => AsyncResult.failure<never, Error>(Cause.fail(error));
const lost = () => refused(new Error("The connection dropped"));

const mount = ({
  isAway = false,
  on = "mac",
  id = ID,
}: {
  readonly isAway?: boolean;
  readonly on?: string;
  readonly id?: AutomationId;
} = {}) => {
  const page = document.createElement("div");
  const root = createRoot(page);
  const render = (isOffered = true) =>
    act(() =>
      root.render(
        <AutomationRunNow
          environmentId={EnvironmentId.make(on)}
          automation={{ ...summary, id }}
          isOffered={isOffered}
          isAway={isAway}
        />,
      ),
    );
  render();
  const sheet = () => page.querySelector("[role=dialog]");
  const button = (label: string, from: Element = page) =>
    [...from.querySelectorAll("button")].find((each) => each.textContent === label)!;
  return {
    sheet,
    render,
    open: (times = 1) => tap(button("Run now"), times),
    send: (times = 1) => tap(button("Run now", sheet()!), times),
    press: (label: string) => tap(button(label, sheet()!)),
    button,
    told: () => sheet()?.querySelector("[role=alert]")?.textContent,
    [Symbol.dispose]: () => act(() => root.unmount()),
  };
};
const tap = async (element: HTMLElement, times = 1) =>
  act(async () => {
    for (let each = 0; each < times; each += 1) element.click();
  });
const sent = (what: string) => server.sent.filter((each) => each.what === what);

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  server.sent.length = 0;
  server.navigate.mockClear();
  server.alert.mockReset();
  let tries = 0;
  server.does = {
    read: () => ok(single()),
    tryIt: () => ok(trial(`try-${(tries += 1)}`)),
    runNow: () => ok({ runId: "run-9" }),
  };
});
afterEach(() => {
  vi.restoreAllMocks();
  // What stays for as long as the app is open.
  const doubt = runDoubts(EnvironmentId.make("mac"), ID);
  doubt.clear(doubt.get()?.asked.trial);
});

it("lists what it will write, word for word, and writes nothing before the yes", async () => {
  using screen = mount();
  await screen.open(2);
  expect(sent("tryIt")).toEqual([{ what: "tryIt", input: { id: "a-1", graph: GRAPH } }]);
  expect(sent("runNow")).toEqual([]);
  const text = screen.sheet()?.textContent ?? "";
  expect(text).toContain("It will really write on VEL-50:");
  expect(text).toContain("Comments on VEL-50");
  expect(text).toContain("Thanks, we look at it.");
  expect(text).toContain("If you say yes to “Close it?”:");
  expect(text.indexOf("If you say yes")).toBeLessThan(text.indexOf("Closed."));
  await screen.press("Cancel");
  expect(screen.sheet()).toBeNull();
  expect(sent("runNow")).toEqual([]);
});

it("runs once for two taps, with the list it showed, then opens the run", async () => {
  using screen = mount();
  await screen.open();
  await screen.send(2);
  expect(sent("runNow")).toEqual([
    { what: "runNow", input: { id: "a-1", version: 4, tryId: "try-1" } },
  ]);
  expect(server.navigate).toHaveBeenCalledExactlyOnceWith("AutomationRun", {
    environmentId: "mac",
    automationId: "a-1",
    runId: "run-9",
  });
});

it("sends the same list again after a lost answer, even once closed, so it cannot run twice", async () => {
  using screen = mount();
  await screen.open();
  server.does.runNow = lost;
  await screen.send();
  expect(screen.told()).toContain("It may not have started. You can safely send it again");
  expect(server.navigate).not.toHaveBeenCalled();
  await screen.press("Cancel");
  await screen.open();
  expect(sent("tryIt")).toHaveLength(1);
  expect(screen.told()).toContain("It may not have started");
  // The first one did start: the server knows the list, and says so.
  server.does.runNow = () => refused(new AutomationRunError({ problem: "used", code: "tryUsed" }));
  await screen.send();
  expect(sent("runNow").map((each) => each.input)).toEqual([
    { id: "a-1", version: 4, tryId: "try-1" },
    { id: "a-1", version: 4, tryId: "try-1" },
  ]);
  expect(screen.told()).toContain("It already ran since this list was made");
});

it("does not say nothing was written when a first answer was lost", async () => {
  using screen = mount();
  await screen.open();
  server.does.runNow = lost;
  await screen.send();
  server.does.runNow = () => refused(new AutomationConflictError({ what: "version" }));
  await screen.send();
  expect(screen.told()).toContain("it may have started the first time");
  expect(screen.told()).not.toContain("nothing was written");
});

it("keeps the list that may have started when its page is left, for that automation alone", async () => {
  {
    using left = mount();
    await left.open();
    server.does.runNow = lost;
    await left.send();
  }
  using back = mount();
  await back.open();
  expect(back.told()).toContain("It may not have started");
  expect(sent("tryIt")).toHaveLength(1);
  for (const other of [{ on: "vps" }, { id: AutomationId.make("a-2") }]) {
    using screen = mount(other);
    await screen.open();
    expect(screen.told()).toBeUndefined();
  }
  server.does.runNow = () => ok({ runId: "run-9" });
  await back.send();
  expect(sent("runNow").map((each) => each.input)).toEqual([
    { id: "a-1", version: 4, tryId: "try-1" },
    { id: "a-1", version: 4, tryId: "try-1" },
  ]);
  // The server said what came of it: the next one is a new list.
  await back.open();
  expect(back.told()).toBeUndefined();
  expect(back.sheet()).not.toBeNull();
});

it("keeps a newer list in doubt when the answer to an older one comes late", async () => {
  let late = () => {};
  using left = mount();
  await left.open();
  server.does.runNow = () => new Promise((resolve) => (late = () => resolve(ok({ runId: "r" }))));
  await left.send();
  using back = mount();
  await back.open();
  // The server no longer takes that list, and its owner asks for a new one, whose answer is lost.
  server.does.runNow = () => refused(new AutomationConflictError({ what: "version" }));
  await back.send();
  await back.press("See the new list");
  server.does.runNow = lost;
  await back.send();
  await act(async () => late());
  using again = mount();
  await again.open();
  expect(again.told()).toContain("It may not have started");
  await again.send();
  expect(sent("runNow").at(-1)?.input).toEqual({ id: "a-1", version: 4, tryId: "try-2" });
});

it("sends no list while another one of the same automation is in doubt", async () => {
  using first = mount();
  await first.open();
  using second = mount();
  await second.open();
  server.does.runNow = lost;
  await second.send();
  await first.send();
  expect(first.told()).toContain("It may not have started");
  expect(sent("runNow")).toHaveLength(1);
  await first.send();
  expect(sent("runNow").at(-1)?.input).toEqual({ id: "a-1", version: 4, tryId: "try-2" });
});

it("names the bot of the machine a step says, not one of the same id here", async () => {
  const graph: Graph = {
    trigger: { type: "time", time: "09:00", timeZone: "Europe/Paris" },
    steps: [
      { id: "bot", title: "", type: "bot", bot: "juno", environment: "vps", brief: [] },
      { id: "away", title: "", type: "bot", bot: "juno", environment: "unknown", brief: [] },
    ],
    links: [
      { from: "trigger", to: "bot" },
      { from: "bot", to: "away" },
    ],
  };
  server.does.read = () => ok(single({ published: graph }));
  const steps = graph.steps.map(({ id }) => ({ step: id, outcome: "held" }) as const);
  server.does.tryIt = () => ok({ on: null, steps, tryId: "t" });
  using screen = mount();
  await screen.open();
  expect(screen.sheet()?.textContent).toContain("Hugo will also get to work");
  expect(screen.sheet()?.textContent).toContain("A bot");
  expect(screen.sheet()?.textContent).not.toContain("Juno");
});

it("keeps the list when its page is left before any answer", async () => {
  {
    using left = mount();
    await left.open();
    server.does.runNow = () => new Promise(() => {});
    await left.send();
  }
  using back = mount();
  await back.open();
  expect(back.told()).toContain("It may not have started");
  expect(sent("tryIt")).toHaveLength(1);
});

it.each([
  new AutomationStorageError({ operation: "write", cause: "disk" }),
  new AutomationRunError({ problem: "Something newer" }),
])("recalls that the first list may have started after a lost answer, then %s", async (error) => {
  using screen = mount();
  await screen.open();
  server.does.runNow = lost;
  await screen.send();
  server.does.runNow = () => refused(error);
  await screen.send();
  expect(screen.told()).toContain("it may have started the first time");
  // Still so once closed and opened again.
  await screen.press("Cancel");
  await screen.open();
  expect(screen.told()).toContain("it may have started the first time");
  expect(sent("tryIt")).toHaveLength(1);
});

it.each([
  [new AutomationConflictError({ what: "version" }), "It was published again"],
  [new AutomationPausedError({ id: ID }), "It was paused meanwhile"],
  [
    new AutomationRunError({ problem: "changed", code: "itemChanged" }),
    "VEL-50 changed since this list was made",
  ],
  [
    new AutomationRunError({ problem: "gone", code: "tryForgotten" }),
    "This list can no longer be used",
  ],
])("asks for a new list when the computer changed it meanwhile: %s", async (error, told) => {
  using screen = mount();
  await screen.open();
  server.does.runNow = () => refused(error);
  await screen.send();
  expect(screen.told()).toContain(told);
  expect(screen.button("Run now", screen.sheet()!)).toBeUndefined();
  server.does.runNow = () => ok({ runId: "run-9" });
  await screen.press("See the new list");
  expect(sent("runNow")).toHaveLength(1);
  await screen.send();
  expect(sent("runNow").at(-1)?.input).toEqual({ id: "a-1", version: 4, tryId: "try-2" });
});

it("says that a run going on keeps it from starting, and that nothing starts later", async () => {
  using screen = mount();
  await screen.open();
  server.does.runNow = () => refused(new AutomationRunError({ problem: "busy", code: "running" }));
  await screen.send();
  expect(screen.told()).toContain("nothing will start later");
  expect(server.navigate).not.toHaveBeenCalled();
});

it.each<[string, () => void, string]>([
  ["the network is cut", () => (server.does.read = lost), "could not be read"],
  [
    "it was paused on the computer",
    () => (server.does.read = () => ok(single({ enabled: false }))),
    "It is paused",
  ],
  [
    "a step is one this version cannot do",
    () =>
      (server.does.read = () =>
        ok(
          single({
            published: {
              ...GRAPH,
              steps: [{ id: "say", title: "", type: "issue", action: "archive" }],
            },
          }),
        )),
    "one this version cannot do",
  ],
  [
    "a step of the try failed",
    () =>
      (server.does.tryIt = () =>
        ok(
          trial("t", {
            steps: [{ step: "say", outcome: "failed", failure: { code: "disconnected" } }],
          }),
        )),
    "cannot be done now",
  ],
  [
    "no issue suits it",
    () => (server.does.tryIt = () => ok({ on: null, items: [], steps: [], tryId: "t" })),
    "No issue or pull request suits",
  ],
  [
    "its service is not connected",
    () =>
      (server.does.tryIt = () =>
        refused(
          new AutomationRunError({ problem: "x", trouble: "disconnected", service: "linear" }),
        )),
    "Linear could not be read: it is not connected",
  ],
])("asks nothing and says why when %s", async (_, given, told) => {
  given();
  using screen = mount();
  await screen.open();
  expect(screen.sheet()).toBeNull();
  expect(server.alert).toHaveBeenCalledExactlyOnceWith(
    "It was not run",
    expect.stringContaining(told),
  );
});

it("keeps telling of a doubt when the automation is paused meanwhile", async () => {
  using screen = mount();
  await screen.open();
  server.does.runNow = lost;
  await screen.send();
  screen.render(false);
  expect(screen.told()).toContain("It may not have started");
});

it("does not put up a list again once the sheet was closed", async () => {
  using screen = mount();
  await screen.open();
  server.does.runNow = () => refused(new AutomationConflictError({ what: "version" }));
  await screen.send();
  let answer = () => {};
  server.does.tryIt = () =>
    new Promise((resolve) => (answer = () => resolve(ok(trial("try-late")))));
  await screen.press("See the new list");
  await screen.press("Cancel");
  await act(async () => answer());
  expect(screen.sheet()).toBeNull();
});

it("tells of a bot under what is written, by its name", async () => {
  const graph: Graph = {
    trigger: { type: "time", time: "09:00", timeZone: "Europe/Paris" },
    steps: [
      { id: "tell", title: "", type: "notify", message: [{ text: "Good morning" }] },
      { id: "bot", title: "", type: "bot", bot: "juno", brief: [{ text: "Sum it up" }] },
    ],
    links: [
      { from: "trigger", to: "tell" },
      { from: "tell", to: "bot" },
    ],
  };
  server.does.read = () => ok(single({ published: graph }));
  server.does.tryIt = () =>
    ok({
      on: null,
      steps: [
        { step: "tell", outcome: "held", text: "Good morning" },
        { step: "bot", outcome: "held" },
      ],
      tryId: "t",
    });
  using screen = mount();
  await screen.open();
  expect(screen.sheet()?.textContent).toContain(
    "Juno will also get to work, and may change other things.",
  );
});

it("cannot be asked for while its machine is away", () => {
  using screen = mount({ isAway: true });
  expect(screen.button("Run now").disabled).toBe(true);
});
