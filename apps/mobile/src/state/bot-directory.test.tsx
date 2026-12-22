import { RegistryContext } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@yunoo/client-runtime/state/shell";
import {
  type Bot,
  BotId,
  type BotLayout,
  EnvironmentId,
  IsoDateTime,
  ProviderInstanceId,
  ThreadId,
} from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { makeThreadShellFixture } from "../test-fixtures";
import type { BotCacheRecord } from "./bot-cache";

type BotList = AsyncResult.AsyncResult<ReadonlyArray<Bot>>;
type BotLayoutResult = AsyncResult.AsyncResult<BotLayout>;
type CachedBots = AsyncResult.AsyncResult<BotCacheRecord | null>;

const fixture = vi.hoisted(() => ({
  lists: undefined as undefined | ((environmentId: string) => Atom.Writable<BotList>),
  layouts: undefined as undefined | ((environmentId: string) => Atom.Writable<BotLayoutResult>),
  cached: undefined as undefined | ((environmentId: string) => Atom.Writable<CachedBots>),
  presentations: undefined as undefined | Atom.Writable<ReadonlyMap<string, unknown>>,
  shells: undefined as undefined | Atom.Writable<ReadonlyArray<EnvironmentThreadShell>>,
  saved: [] as Array<{ readonly environmentId: string; readonly record: BotCacheRecord }>,
}));

vi.mock("./bots", () => ({
  botEnvironment: {
    list: (target: { readonly environmentId: string }) => fixture.lists?.(target.environmentId),
    layout: (target: { readonly environmentId: string }) => fixture.layouts?.(target.environmentId),
  },
}));
vi.mock("./presentation", () => ({
  environmentPresentations: {
    get presentationsAtom() {
      return fixture.presentations;
    },
  },
}));
vi.mock("./threads", () => ({
  environmentThreadShells: {
    get visibleThreadShellsAtom() {
      return fixture.shells;
    },
  },
}));
// The saved record stands in for the effect: the runtime mock records what it is asked to run.
vi.mock("./bot-cache", () => ({
  cachedBotsAtom: (environmentId: string) => fixture.cached?.(environmentId),
  saveBotCache: (environmentId: string, record: BotCacheRecord) => ({ environmentId, record }),
}));
vi.mock("../lib/runtime", () => ({
  runtime: {
    runPromise: (saved: { readonly environmentId: string; readonly record: BotCacheRecord }) => {
      fixture.saved.push(saved);
      return Promise.resolve();
    },
  },
}));

vi.mock("./workspace", () => ({ useConnectionsReady: () => true }));

import { useBot, useBotDirectory } from "./bot-directory";
import { directoryBots } from "./bot-directory.logic";

const atelier = EnvironmentId.make("atelier");
const decodeBotId = Schema.decodeSync(BotId);
const decodeIso = Schema.decodeSync(IsoDateTime);
const bot = (id: string): Bot => ({
  id: decodeBotId(id),
  name: id,
  role: "",
  picture: { kind: "yunoo", color: "#38a8f5", accessory: "glasses" },
  projects: [],
  model: null,
  effort: null,
  permissions: "full-access",
  skills: [],
  mergesAlone: false,
  createdAt: decodeIso("2026-12-01T09:00:00.000Z"),
  updatedAt: decodeIso("2026-12-01T09:00:00.000Z"),
});
const arthur = bot("arthur");
const romane = bot("romane");

const presentation = (phase: "connected" | "offline") => ({
  entry: { enabled: true, target: { label: "atelier" } },
  connection: { phase },
});
const working: EnvironmentThreadShell["runtime"] = {
  status: "running",
  providerName: "Codex",
  providerInstanceId: ProviderInstanceId.make("codex"),
  activeRunId: null,
  lastError: null,
  updatedAt: "2026-12-19T09:00:00.000Z",
};
const taskOf = (owner: Bot, runtime: EnvironmentThreadShell["runtime"] = null) => {
  const shell = makeThreadShellFixture({
    environmentId: atelier,
    id: ThreadId.make("task"),
    runtime,
  });
  return { ...shell, source: { ...shell.source, botId: owner.id } };
};

function setup(input: { readonly phase?: "connected" | "offline" } = {}) {
  const lists = Atom.family((_environmentId: string) =>
    Atom.make<BotList>(AsyncResult.initial()).pipe(Atom.keepAlive),
  );
  const layouts = Atom.family((_environmentId: string) =>
    Atom.make<BotLayoutResult>(AsyncResult.initial()).pipe(Atom.keepAlive),
  );
  const cached = Atom.family((_environmentId: string) =>
    Atom.make<CachedBots>(AsyncResult.success(null)).pipe(Atom.keepAlive),
  );
  fixture.lists = lists;
  fixture.layouts = layouts;
  fixture.cached = cached;
  fixture.presentations = Atom.make<ReadonlyMap<string, unknown>>(
    new Map([[atelier, presentation(input.phase ?? "connected")]]),
  ).pipe(Atom.keepAlive);
  fixture.shells = Atom.make<ReadonlyArray<EnvironmentThreadShell>>([]).pipe(Atom.keepAlive);
  fixture.saved = [];

  const registry = AtomRegistry.make();
  const container = document.createElement("div");
  const root = createRoot(container);
  function Probe() {
    const directory = useBotDirectory(null);
    const first = directoryBots(directory)[0];
    const one = useBot(atelier, arthur.id);
    return (
      <output>
        {JSON.stringify({
          first: first?.bot.name ?? null,
          mood: first?.mood ?? null,
          offline: first?.offline ?? null,
          fromCache: first?.fromCache ?? null,
          sections: directory.blocks.flatMap((block) =>
            block.ungrouped.map((entry) => entry.bot.name),
          ),
          one: one?.mood ?? null,
        })}
      </output>
    );
  }
  return {
    registry,
    lists,
    layouts,
    cached,
    async render() {
      await act(async () =>
        root.render(
          <RegistryContext value={registry}>
            <Probe />
          </RegistryContext>,
        ),
      );
    },
    read: () =>
      JSON.parse(container.querySelector("output")?.textContent ?? "{}") as {
        first: string | null;
        mood: string | null;
        offline: boolean | null;
        fromCache: boolean | null;
        sections: ReadonlyArray<string>;
        one: string | null;
      },
    async set<A>(atom: Atom.Writable<A>, value: A) {
      await act(async () => registry.set(atom, value));
    },
    dispose() {
      act(() => root.unmount());
      registry.dispose();
    },
  };
}

let current: ReturnType<typeof setup> | undefined;
beforeEach(() => vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true));
const start = (input?: Parameters<typeof setup>[0]) => (current = setup(input));
afterEach(() => {
  current?.dispose();
  vi.unstubAllGlobals();
});

describe("the bot directory hooks", () => {
  it("lists the bots the server sent in the desktop order", async () => {
    const h = start();
    await h.render();
    expect(h.read().first).toBeNull();
    await h.set(h.lists(atelier), AsyncResult.success([arthur, romane]));
    await h.set(
      h.layouts(atelier),
      AsyncResult.success({ ungrouped: [romane.id, arthur.id], groups: [] }),
    );
    expect(h.read()).toMatchObject({
      first: "romane",
      sections: ["romane", "arthur"],
      offline: false,
    });
  });

  it("turns a bot to working when it starts a task, without a reload", async () => {
    const h = start();
    await h.render();
    await h.set(h.lists(atelier), AsyncResult.success([arthur]));
    expect(h.read()).toMatchObject({ mood: "idle", one: "idle" });
    await h.set(fixture.shells!, [taskOf(arthur, working)]);
    expect(h.read()).toMatchObject({ mood: "working", one: "working" });
  });

  it("keeps the bots with their last state, offline, when the machine stops answering", async () => {
    const h = start();
    await h.render();
    await h.set(h.lists(atelier), AsyncResult.success([arthur]));
    await h.set(fixture.shells!, [taskOf(arthur, working)]);
    await h.set(fixture.presentations!, new Map([[atelier, presentation("offline")]]));
    expect(h.read()).toMatchObject({ first: "arthur", mood: "working", offline: true });
  });

  it("keeps the last list when the subscription fails", async () => {
    const h = start();
    await h.render();
    const success = AsyncResult.success([arthur]);
    await h.set(h.lists(atelier), success);
    await h.set(
      h.lists(atelier),
      AsyncResult.failure<ReadonlyArray<Bot>, never>(
        // The connection dropped: the failure carries the last success.
        Cause.interrupt(),
        { previousSuccess: Option.some(success) },
      ),
    );
    expect(h.read().first).toBe("arthur");
  });

  it("starts from the saved bots while the machine has not answered", async () => {
    const h = start({ phase: "offline" });
    await h.set(
      h.cached(atelier),
      AsyncResult.success({
        bots: [arthur],
        layout: { ungrouped: [arthur.id], groups: [] },
      } satisfies BotCacheRecord),
    );
    await h.render();
    expect(h.read()).toMatchObject({ first: "arthur", offline: true, fromCache: true });
  });

  it("marks the saved bots as such while connected, until the server sends its list", async () => {
    const h = start();
    await h.set(
      h.cached(atelier),
      AsyncResult.success({
        bots: [arthur],
        layout: { ungrouped: [arthur.id], groups: [] },
      } satisfies BotCacheRecord),
    );
    await h.render();
    expect(h.read()).toMatchObject({ first: "arthur", offline: false, fromCache: true });
    await h.set(h.lists(atelier), AsyncResult.success([arthur]));
    expect(h.read()).toMatchObject({ fromCache: false });
  });

  it("keeps the saved order until the live layout arrives", async () => {
    const h = start();
    await h.set(
      h.cached(atelier),
      AsyncResult.success({
        bots: [arthur, romane],
        layout: { ungrouped: [romane.id, arthur.id], groups: [] },
      } satisfies BotCacheRecord),
    );
    await h.render();
    await h.set(h.lists(atelier), AsyncResult.success([arthur, romane]));
    expect(h.read()).toMatchObject({ first: "romane", sections: ["romane", "arthur"] });
    await h.set(
      h.layouts(atelier),
      AsyncResult.success({ ungrouped: [arthur.id, romane.id], groups: [] }),
    );
    expect(h.read()).toMatchObject({ first: "arthur", sections: ["arthur", "romane"] });
  });

  it("does not save over the saved layout when the list arrives before the layout", async () => {
    const h = start();
    const layout = { ungrouped: [romane.id, arthur.id], groups: [] };
    await h.set(
      h.cached(atelier),
      AsyncResult.success({ bots: [arthur, romane], layout } satisfies BotCacheRecord),
    );
    await h.render();
    await h.set(h.lists(atelier), AsyncResult.success([arthur, romane]));
    await act(async () => Promise.resolve());
    expect(fixture.saved.every((entry) => entry.record.layout !== null)).toBe(true);
    expect(fixture.saved.at(-1)?.record.layout).toEqual(layout);
  });

  it("saves the bots as they arrive", async () => {
    const h = start();
    await h.render();
    await h.set(h.lists(atelier), AsyncResult.success([arthur]));
    await h.set(h.layouts(atelier), AsyncResult.success({ ungrouped: [arthur.id], groups: [] }));
    await act(async () => Promise.resolve());
    expect(fixture.saved.at(-1)).toEqual({
      environmentId: atelier,
      record: { bots: [arthur], layout: { ungrouped: [arthur.id], groups: [] } },
    });
  });
});
