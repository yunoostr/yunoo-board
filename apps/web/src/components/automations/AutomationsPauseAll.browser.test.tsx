import type { EnvironmentAutomation } from "@yunoo/client-runtime/state/automations";
import { type SpaceView, spaceView } from "@yunoo/client-runtime/state/open-space";
import { shownSpaces } from "@yunoo/client-runtime/state/spaces";
import { AutomationId, type AutomationsHeld, EnvironmentId, SpaceId } from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { render } from "../../../test/render";
import { NewDesignFrame } from "../../../test/newDesignFrame";
import { FrameList } from "../new-design/appFrameSlots";
import { AutomationsBar } from "../new-design/automations/AutomationsBar";
import { AutomationsHome } from "../new-design/automations/AutomationsHome";
import { useAutomationsView } from "../new-design/automations/automationsView";
import { PauseAll, PausedTogether } from "./AutomationsPauseAll";

const mac = EnvironmentId.make("mac");
const vps = EnvironmentId.make("vps");
type Result = AsyncResult.AsyncResult<unknown, unknown>;
const state = vi.hoisted(() => ({
  pausable: [] as Array<unknown>,
  view: null as SpaceView | null,
  /** What the pages read; the button alone is given its own. */
  entries: [] as Array<EnvironmentAutomation>,
  isSure: true,
  asked: [] as Array<string>,
  sent: [] as Array<string>,
  answers: new Map<string, unknown>(),
  /** Nothing answers before it: a machine takes longer than a second click. */
  slow: Promise.resolve(),
  toasts: [] as Array<{ readonly type?: string; readonly title?: unknown; description?: unknown }>,
}));

/** What a command or a read is, from its label. */
const nameOf = (label: string) => label.split(":").at(-1)!;
const answer = async (name: string, environmentId: string) => {
  state.sent.push(`${name} ${environmentId}`);
  await state.slow;
  return (state.answers.get(`${name} ${environmentId}`) ?? AsyncResult.success({})) as Result;
};
/** Clicks twice before the machine answers. */
const clickTwice = async (button: { readonly dblClick: () => Promise<void> }) => {
  const { promise, resolve } = Promise.withResolvers<void>();
  state.slow = promise;
  await button.dblClick();
  resolve();
};
type Call = { readonly environmentId: string };

vi.mock(import("~/state/automations"), async (original) => ({
  ...(await original()),
  usePausableEnvironments: (() => state.pausable) as never,
  useAutomations: () => ({
    entries: state.entries,
    environments: [mac, vps],
    stopped: [],
    off: [],
    services: new Map(),
    loading: [],
    loaded: true,
    unread: [],
    waiting: new Map(),
  }),
}));
vi.mock(import("~/state/environments"), async (original) => ({
  ...(await original()),
  useEnvironments: (() => ({
    environments: [
      { environmentId: mac, label: "Mac", phase: "connected" },
      { environmentId: vps, label: "VPS", phase: "connected" },
      { environmentId: "studio", label: "Studio", phase: "offline" },
    ].map(({ phase, ...each }) => ({ ...each, connection: { phase }, entry: { enabled: true } })),
  })) as never,
}));
vi.mock(import("~/state/spaces"), async (original) => ({
  ...(await original()),
  useSpaceView: () => state.view ?? spaceView(new Map(), null),
}));
vi.mock(import("~/state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: ((command: { readonly label: string }) => (call: Call) =>
    answer(nameOf(command.label), call.environmentId)) as never,
}));
vi.mock(import("~/state/use-atom-query-runner"), async (original) => ({
  ...(await original()),
  useAtomQueryRunner: ((
    family: (target: object) => { readonly label?: readonly [string, string] },
  ) =>
    (call: Call) =>
      answer(
        family(call).label![0].includes("held") ? "held" : "list",
        call.environmentId,
      )) as never,
}));
vi.mock(import("~/confirmDialog"), async (original) => ({
  ...(await original()),
  requestConfirmDialog: (text: string) => {
    state.asked.push(text);
    return Promise.resolve(state.isSure);
  },
}));
vi.mock(import("../ui/toast"), async (original) => {
  const real = await original();
  return {
    ...real,
    toastManager: {
      ...real.toastManager,
      add: ((toast: (typeof state.toasts)[number]) => {
        state.toasts.push(toast);
        return "toast";
      }) as never,
    },
  };
});

const held = (pausing: AutomationsHeld["pausing"]) =>
  AsyncResult.success({
    active: [],
    unfinishedRuns: 0,
    pausedRuns: 0,
    waitingStarts: 0,
    pausing,
  });
const seed = () => {
  Object.assign(state, {
    pausable: [mac, vps],
    view: null,
    entries: [],
    isSure: true,
    asked: [],
    sent: [],
    toasts: [],
    slow: Promise.resolve(),
    answers: new Map([
      [`held ${mac}`, held({ active: 2, underWay: 1, waiting: 0 })],
      [`held ${vps}`, held({ active: 1, underWay: 1, waiting: 3 })],
    ]),
  });
};
const entry = (environmentId: EnvironmentId, enabled = true): EnvironmentAutomation => ({
  environmentId,
  automation: {
    id: AutomationId.make(`of-${environmentId}`),
    name: "Monday report",
    enabled,
    publishedVersion: 1,
    createdAt: "2026-12-20T09:00:00.000Z",
    updatedAt: "2026-12-20T09:00:00.000Z",
    trigger: "time",
    steps: ["notify"],
    lastRun: null,
    nextRunAt: null,
    pausedAt: null,
  },
});
const both = [
  { id: mac, label: "Mac", hasCode: false },
  { id: vps, label: "VPS", hasCode: true },
];

it("says what a pause of all does on every machine, then sends it once", async () => {
  seed();
  await using screen = await render(
    <PauseAll machines={both} entries={[entry(mac), entry(vps)]} isSeveral />,
  );
  await clickTwice(screen.getByRole("button", { name: "Pause all" }));
  await vi.waitFor(() => expect(state.sent).toContain(`list ${vps}`));
  expect(state.asked).toEqual([
    [
      "Pause all automations on Mac, VPS?",
      "3 automations are on, scheduled tasks included. They start nothing more until you turn them back on.",
      "2 runs are under way: they go to their end.",
      "3 starts that wait their turn are dropped.",
      "Workflow files are not paused: they are stopped from their own page.",
    ].join("\n"),
  ]);
  expect(state.sent.filter((each) => each.startsWith("pause-all"))).toEqual([
    `pause-all ${mac}`,
    `pause-all ${vps}`,
  ]);
  expect(state.toasts).toEqual([]);
});

it("pauses nothing when the person says no", async () => {
  seed();
  state.isSure = false;
  await using screen = await render(
    <PauseAll machines={both.slice(0, 1)} entries={[entry(mac)]} isSeveral={false} />,
  );
  const button = screen.getByRole("button", { name: "Pause all" });
  await button.click();
  await expect.element(button).toBeEnabled();
  expect(state.asked[0]).toMatch(/^Pause all automations\?\n2 automations are on/);
  expect(state.asked[0]).not.toContain("Workflow files");
  expect(state.sent).toEqual([`held ${mac}`]);
});

/** Opens a space that is on the Mac alone. */
const openShop = () => {
  const at = { createdAt: "2026-12-10T00:00:00.000Z", updatedAt: "2026-12-10T00:00:00.000Z" };
  const space = { color: "#c8643c", icon: null, ...at };
  const shop = SpaceId.make("shop");
  const spaces = [
    { id: SpaceId.make("home"), name: null, isDefault: true, ...space },
    { id: shop, name: "Bookshop", isDefault: false, ...space },
  ];
  state.view = spaceView(
    new Map([
      [mac, shownSpaces({ spaces, bots: [] }, "Mac")],
      [vps, shownSpaces(null, "VPS")],
    ]),
    { environmentId: mac, spaceId: shop },
  );
};

it("in one space, pauses every machine and turns them all back on", async () => {
  seed();
  openShop();
  await using screen = await render(
    <>
      <PauseAll machines={both} entries={[entry(mac), entry(vps)]} isSeveral isIcon />
      <PausedTogether
        machines={both.map(({ id, label }) => ({ id, label, count: 2 }))}
        machine={undefined}
      />
    </>,
  );
  await screen.getByRole("button", { name: "Pause all, in every space" }).click();
  await vi.waitFor(() => expect(state.sent).toContain(`pause-all ${vps}`));
  expect(state.sent).toContain(`pause-all ${mac}`);
  expect(state.asked[0]).toMatch(/^Pause all automations of every space on Mac, VPS\?\n/);
  await expect.element(screen.getByText(/^4 automations were paused/)).toBeVisible();
  await expect.element(screen.getByText(/^This is for every space\./)).toBeVisible();
  state.answers.set(`resume-all ${mac}`, AsyncResult.success({ resumed: 2, refused: [] }));
  state.answers.set(`resume-all ${vps}`, AsyncResult.failure(Cause.fail(new Error("Disk full."))));
  await screen.getByRole("button", { name: "Turn them back on" }).click();
  await vi.waitFor(() => expect(state.toasts).toHaveLength(1));
  expect(state.sent).toContain(`resume-all ${mac}`);
  expect(state.toasts[0]).toMatchObject({
    title: "The automations of VPS could not be turned back on",
    description: "Disk full.",
  });
});

it("from the page of a space that is on one machine, pauses the other too", async () => {
  seed();
  openShop();
  const inShop = entry(mac);
  state.entries = [
    { ...inShop, automation: { ...inShop.automation, spaceId: SpaceId.make("shop") } },
    entry(vps),
  ];
  // Chosen in another space, the VPS has nothing in this one.
  useAutomationsView.setState({ show: "all", query: null, machines: [vps], last: null });
  {
    await using screen = await render(
      <NewDesignFrame>
        <FrameList title="Automations">
          <AutomationsBar />
        </FrameList>
      </NewDesignFrame>,
    );
    await expect.element(screen.getByRole("link", { name: /^Monday report/ })).toBeVisible();
    await screen.getByRole("button", { name: "Pause all, in every space" }).click();
    await vi.waitFor(() => expect(state.toasts).toHaveLength(1));
    await vi.waitFor(() =>
      expect(state.sent.filter((each) => each.startsWith("pause-all"))).toEqual([
        `pause-all ${mac}`,
        `pause-all ${vps}`,
      ]),
    );
    expect(state.toasts[0]).toMatchObject({
      title: "The automations of Studio could not be paused",
      description: "Studio is not connected.",
    });
  }
  state.entries = state.entries.map(({ automation, environmentId }) => ({
    environmentId,
    automation: { ...automation, enabled: false, pausedTogether: true },
  }));
  await using screen = await render(
    <NewDesignFrame>
      <AutomationsHome search={{}} />
    </NewDesignFrame>,
  );
  await expect.element(screen.getByText(/^2 automations were paused/)).toBeVisible();
  await expect.element(screen.getByText(/^This is for every space\./)).toBeVisible();
});

it("in one space, names every machine it could not pause", async () => {
  seed();
  openShop();
  const old = EnvironmentId.make("old");
  // The VPS takes the question and never answers it.
  const late = new AbortController();
  using _limit = vi.spyOn(AbortSignal, "timeout").mockReturnValue(late.signal);
  state.answers.set(
    `held ${vps}`,
    new Promise((resolve) =>
      late.signal.addEventListener("abort", () => resolve(AsyncResult.failure(Cause.interrupt()))),
    ),
  );
  await using screen = await render(
    <PauseAll
      machines={[...both, { id: old, label: "Old", hasCode: false }]}
      // The list of the VPS could not be read: nothing says that it has some on.
      entries={[entry(mac), entry(old)]}
      isSeveral
      isIcon
      away={["Studio"]}
    />,
  );
  await screen.getByRole("button", { name: "Pause all, in every space" }).click();
  await vi.waitFor(() => expect(state.sent).toContain(`held ${vps}`));
  late.abort();
  await vi.waitFor(() => expect(state.sent).toContain(`pause-all ${mac}`));
  expect(state.asked[0]).toMatch(/^Pause all automations of every space on Mac\?\n/);
  expect(state.toasts.map(({ title, description }) => [title, description])).toEqual([
    ["The automations of VPS could not be paused", "It did not answer in time."],
    [
      "The automations of Old could not be paused",
      "Its version, or your access to it, does not allow it.",
    ],
    ["The automations of Studio could not be paused", "Studio is not connected."],
  ]);
});

it("names the machine that could not be paused, and pauses the other", async () => {
  seed();
  state.answers.set(`pause-all ${mac}`, AsyncResult.failure(Cause.fail(new Error("Disk full."))));
  await using screen = await render(
    <PauseAll machines={both} entries={[entry(mac), entry(vps)]} isSeveral />,
  );
  await screen.getByRole("button", { name: "Pause all" }).click();
  await vi.waitFor(() => expect(state.toasts).toHaveLength(1));
  expect(state.toasts[0]).toMatchObject({
    title: "The automations of Mac could not be paused",
    description: "Disk full.",
  });
  expect(state.sent).toContain(`pause-all ${vps}`);
});

it("is offered only where something is on, on a machine that can", async () => {
  seed();
  await using screen = await render(
    <PauseAll machines={both} entries={[entry(mac, false)]} isSeveral />,
  );
  const button = screen.getByRole("button", { name: "Pause all" });
  await expect.element(button).not.toBeInTheDocument();
  state.pausable = [];
  await screen.rerender(<PauseAll key="old" machines={both} entries={[entry(mac)]} isSeveral />);
  await expect.element(button).not.toBeInTheDocument();
});

it("turns back on what it paused, and names those that stay paused", async () => {
  seed();
  state.answers.set(
    `resume-all ${mac}`,
    AsyncResult.success({ resumed: 1, refused: [{ id: "a2", name: "Move day" }] }),
  );
  await using screen = await render(
    <PausedTogether machines={[{ id: mac, label: "Mac", count: 2 }]} machine="Mac" />,
  );
  await expect
    .element(screen.getByText("2 automations were paused with “Pause all” on Mac"))
    .toBeVisible();
  await clickTwice(screen.getByRole("button", { name: "Turn them back on" }));
  await vi.waitFor(() => expect(state.sent).toEqual([`resume-all ${mac}`, `list ${mac}`]));
  expect(state.toasts).toMatchObject([
    {
      title: "Some stay paused",
      description: "They cannot run as they are: Move day. Open them to see why.",
    },
  ]);

  state.pausable = [];
  await screen.rerender(
    <PausedTogether
      key="read"
      machines={[{ id: mac, label: "Mac", count: 1 }]}
      machine={undefined}
    />,
  );
  await expect.element(screen.getByText("1 automation was paused with “Pause all”")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Turn them back on" })).toBeDisabled();
});
