import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  type ServerSettings,
  type WorktreeUsage,
} from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { SidebarWorktreeCleanupOffer } from "./SidebarWorktreeCleanupOffer";

const GB = 1024 ** 3;

interface Machine {
  readonly usage: WorktreeUsage;
  readonly settings: ServerSettings;
  readonly canWrite: boolean;
  /** Its server is older than the disk space measure. */
  readonly isOld: boolean;
}

const state = vi.hoisted(() => ({
  machines: new Map<string, Machine>(),
  presentationsAtom: Symbol("presentationsAtom"),
  update: vi.fn(),
  toast: vi.fn(),
}));
vi.mock(import("../ui/toast"), async (original) => {
  const actual = await original();
  return { ...actual, toastManager: { ...actual.toastManager, add: state.toast } };
});
vi.mock("../../state/presentation", async (original) => ({
  ...(await original<typeof import("../../state/presentation")>()),
  environmentPresentations: { presentationsAtom: state.presentationsAtom },
}));
vi.mock("../../state/environmentAtomList", () => ({
  environmentIdsKey: (ids: ReadonlyArray<string>) => ids.join(),
  environmentAtomList: (name: string) => (ids: string) => `${name}:${ids}`,
}));
vi.mock("../../state/entities", () => ({
  useServerConfigs: () =>
    new Map(
      [...state.machines].map(([id, { settings, isOld }]) => [
        id,
        {
          settings,
          environment: { label: id, capabilities: isOld ? {} : { worktreeUsage: true } },
        },
      ]),
    ),
}));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => state.update }));
vi.mock("@effect/atom-react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@effect/atom-react")>();
  return {
    ...actual,
    useAtomValue: (atom: Parameters<typeof actual.useAtomValue>[0] | symbol | string) => {
      const [name, ids = ""] = typeof atom === "string" ? atom.split(":") : [];
      const machines = ids.split(",").flatMap((id) => state.machines.get(id) ?? []);
      if (atom === state.presentationsAtom)
        return new Map(
          [...state.machines.keys()].map((id) => [id, { connection: { phase: "connected" } }]),
        );
      if (name === "web-worktree-usages")
        return machines.map(({ usage }) => AsyncResult.success(usage));
      if (name === "web-worktree-cleanup-permissions")
        return machines.map(({ canWrite }) => canWrite);
      return actual.useAtomValue(atom as Parameters<typeof actual.useAtomValue>[0]);
    },
  };
});

const machine = (
  count: number,
  gigabytes: number,
  reclaimable: number,
  {
    canWrite = true,
    isOld = false,
    ...settings
  }: Partial<ServerSettings> & { readonly canWrite?: boolean; readonly isOld?: boolean } = {},
): Machine => ({
  canWrite,
  isOld,
  settings: { ...DEFAULT_SERVER_SETTINGS, ...settings },
  usage: {
    status: "ready",
    cleaning: false,
    count,
    measuredCount: count,
    bytes: gigabytes * GB,
    reclaimable: { count: 3, bytes: reclaimable * GB },
    kept: [],
    lastCleanup: null,
  },
});

const show = (machines: Record<string, Machine>) => {
  state.machines = new Map(Object.entries(machines));
  state.update.mockReset().mockResolvedValue(AsyncResult.success(DEFAULT_SERVER_SETTINGS));
  state.toast.mockReset();
  return render(<SidebarWorktreeCleanupOffer />);
};

it("names each machine, adds up the space and turns cleanup on for all of them", async () => {
  await using screen = await show({ studio: machine(24, 38, 21), laptop: machine(11, 9, 4) });
  const text = screen.container.textContent;
  expect(text).toContain("About 25.0 GB can be freed");
  expect(text).toContain("studio24 working copies, 38.0 GB. About 21.0 GB to free.");
  expect(text).toContain("laptop11 working copies, 9.00 GB. About 4.00 GB to free.");
  expect(text).toContain("Files Git ignores, such as .env, go too.");
  await page.getByRole("button", { name: "Turn on" }).click();
  expect(state.update.mock.calls.map(([call]) => call)).toEqual(
    ["studio", "laptop"].map((id) => ({
      environmentId: EnvironmentId.make(id),
      input: { patch: { storageCleanup: { worktreeOnMerge: true } } },
    })),
  );
});

it.each([
  ["studio", "laptop"],
  ["laptop", "studio"],
])("turns cleanup on for the others when %s does not answer, and says so", async (lost, other) => {
  await using _screen = await show({ studio: machine(24, 38, 21), laptop: machine(11, 9, 4) });
  state.update.mockImplementation(async ({ environmentId }: { readonly environmentId: string }) =>
    environmentId === lost
      ? AsyncResult.failure(Cause.fail(new Error(`${lost} is not connected.`)))
      : AsyncResult.success(DEFAULT_SERVER_SETTINGS),
  );
  await page.getByRole("button", { name: "Turn on" }).click();
  await expect
    .poll(() => state.toast.mock.calls)
    .toEqual([
      [
        {
          type: "error",
          title: "Setting saved on some environments",
          description: `Could not save on ${lost}: ${lost} is not connected.\nSaved on ${other}.`,
        },
      ],
    ]);
  expect(state.update).toHaveBeenCalledTimes(2);
  // The button works again, for the machine that still needs it.
  await expect.element(page.getByRole("button", { name: "Turn on" })).toBeEnabled();
});

it("leaves out a machine that is not full, and names the one that is", async () => {
  await using screen = await show({ studio: machine(24, 38, 21), laptop: machine(2, 1, 1) });
  expect(screen.container.textContent).toContain("About 21.0 GB can be freed on studio");
  expect(screen.container.textContent).not.toContain("laptop");
});

it("saves Later on the server, a week from now", async () => {
  vi.setSystemTime(Date.parse("2026-12-22T10:00:00Z"));
  using _clock = { [Symbol.dispose]: () => vi.useRealTimers() };
  await using _screen = await show({ studio: machine(24, 38, 21) });
  await page.getByRole("button", { name: "Later" }).click();
  expect(state.update).toHaveBeenCalledExactlyOnceWith({
    environmentId: EnvironmentId.make("studio"),
    input: { patch: { worktreeCleanupOfferSnoozedUntil: "2026-12-29T10:00:00.000Z" } },
  });
});

it("says nothing when it cannot help", async () => {
  await using screen = await show({
    on: machine(24, 38, 21, {
      storageCleanup: { ...DEFAULT_SERVER_SETTINGS.storageCleanup, worktreeOnMerge: true },
    }),
    readOnly: machine(24, 38, 21, { canWrite: false }),
    nothingToFree: machine(24, 38, 0),
    oldServer: machine(24, 38, 21, { isOld: true }),
  });
  expect(screen.container.querySelector("[data-worktree-cleanup-offer]")).toBeNull();
});
