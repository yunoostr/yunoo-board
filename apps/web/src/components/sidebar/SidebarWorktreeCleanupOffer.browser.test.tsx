import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  type ServerSettings,
  type WorktreeUsage,
} from "@yunoo/contracts";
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
}

const state = vi.hoisted(() => ({
  machines: new Map<string, Machine>(),
  presentationsAtom: Symbol("presentationsAtom"),
  update: vi.fn(),
}));
vi.mock("../../state/presentation", () => ({
  environmentPresentations: { presentationsAtom: state.presentationsAtom },
}));
vi.mock("../../state/environmentAtomList", () => ({
  environmentIdsKey: (ids: ReadonlyArray<string>) => ids.join(),
  environmentAtomList: (name: string) => () => name,
}));
vi.mock("../../state/entities", () => ({
  useServerConfigs: () =>
    new Map(
      [...state.machines].map(([id, { settings }]) => [
        id,
        { settings, environment: { label: id, capabilities: { worktreeUsage: true } } },
      ]),
    ),
}));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => state.update }));
vi.mock("@effect/atom-react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@effect/atom-react")>();
  return {
    ...actual,
    useAtomValue: (atom: Parameters<typeof actual.useAtomValue>[0] | symbol | string) => {
      const machines = [...state.machines.values()];
      if (atom === state.presentationsAtom)
        return new Map(
          [...state.machines.keys()].map((id) => [id, { connection: { phase: "connected" } }]),
        );
      if (atom === "web-worktree-usages")
        return machines.map(({ usage }) => AsyncResult.success(usage));
      if (atom === "web-worktree-cleanup-permissions")
        return machines.map(({ canWrite }) => canWrite);
      return actual.useAtomValue(atom as Parameters<typeof actual.useAtomValue>[0]);
    },
  };
});

const machine = (
  count: number,
  gigabytes: number,
  reclaimable: number,
  { canWrite = true, ...settings }: Partial<ServerSettings> & { readonly canWrite?: boolean } = {},
): Machine => ({
  canWrite,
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
  state.update.mockReset().mockResolvedValue(undefined);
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
  });
  expect(screen.container.querySelector("[data-worktree-cleanup-offer]")).toBeNull();
});
