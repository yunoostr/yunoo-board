import { RegistryContext } from "@effect/atom-react";
import type { ShownBots } from "@yunoo/client-runtime/state/shown-bots";
import type { EnvironmentThreadShell } from "@yunoo/client-runtime/state/shell";
import {
  type Bot,
  BotId,
  EnvironmentId,
  IsoDateTime,
  ProviderInstanceId,
  ThreadId,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { Atom, AtomRegistry } from "effect/reactivity";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { makeThreadShellFixture } from "../test-fixtures";

const fixture = vi.hoisted(() => ({
  shown: undefined as undefined | ((environmentId: string) => Atom.Writable<ShownBots>),
  presentations: undefined as undefined | Atom.Writable<ReadonlyMap<string, unknown>>,
  shells: undefined as undefined | Atom.Writable<ReadonlyArray<EnvironmentThreadShell>>,
  forgetBotPhoto: vi.fn(),
}));

vi.mock("./bots", () => ({
  shownBotsAtom: (environmentId: string) => fixture.shown?.(environmentId),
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
vi.mock("../lib/projectFaviconDatabaseCache", () => ({
  projectFaviconDatabaseCache: { forgetBotPhoto: fixture.forgetBotPhoto },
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

const NOTHING: ShownBots = { bots: null, layout: null, kept: false, live: false, failed: false };
const sent = (bots: ReadonlyArray<Bot>, order: ReadonlyArray<Bot> = bots): ShownBots => ({
  bots,
  layout: { ungrouped: order.map((entry) => entry.id), groups: [] },
  kept: false,
  live: true,
  failed: false,
});
const kept = (bots: ReadonlyArray<Bot>, order?: ReadonlyArray<Bot>): ShownBots => ({
  ...sent(bots, order),
  kept: true,
  live: false,
});

function setup(input: { readonly phase?: "connected" | "offline" } = {}) {
  const shown = Atom.family((_environmentId: string) =>
    Atom.make<ShownBots>(NOTHING).pipe(Atom.keepAlive),
  );
  fixture.shown = shown;
  fixture.presentations = Atom.make<ReadonlyMap<string, unknown>>(
    new Map([[atelier, presentation(input.phase ?? "connected")]]),
  ).pipe(Atom.keepAlive);
  fixture.shells = Atom.make<ReadonlyArray<EnvironmentThreadShell>>([]).pipe(Atom.keepAlive);
  fixture.forgetBotPhoto.mockClear();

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
          loading: directory.loading,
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
    shown,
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
        loading: boolean;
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
    expect(h.read()).toMatchObject({ first: null, loading: true });
    await h.set(h.shown(atelier), sent([arthur, romane], [romane, arthur]));
    expect(h.read()).toMatchObject({
      first: "romane",
      sections: ["romane", "arthur"],
      offline: false,
      loading: false,
    });
  });

  it("turns a bot to working when it starts a task, without a reload", async () => {
    const h = start();
    await h.render();
    await h.set(h.shown(atelier), sent([arthur]));
    expect(h.read()).toMatchObject({ mood: "idle", one: "idle" });
    await h.set(fixture.shells!, [taskOf(arthur, working)]);
    expect(h.read()).toMatchObject({ mood: "working", one: "working" });
  });

  it("keeps the bots with their last state, offline, when the machine stops answering", async () => {
    const h = start();
    await h.render();
    await h.set(h.shown(atelier), sent([arthur]));
    await h.set(fixture.shells!, [taskOf(arthur, working)]);
    await h.set(fixture.presentations!, new Map([[atelier, presentation("offline")]]));
    expect(h.read()).toMatchObject({ first: "arthur", mood: "working", offline: true });
  });

  it("starts from the kept bots in their order, then drops one deleted elsewhere", async () => {
    const h = start();
    await h.set(h.shown(atelier), kept([arthur, romane], [romane, arthur]));
    await h.render();
    expect(h.read()).toMatchObject({
      sections: ["romane", "arthur"],
      offline: false,
      fromCache: true,
      loading: false,
    });
    await h.set(h.shown(atelier), sent([arthur]));
    expect(h.read()).toMatchObject({ sections: ["arthur"], fromCache: false });
  });

  it("starts from the kept bots while the machine is away", async () => {
    const h = start({ phase: "offline" });
    await h.set(h.shown(atelier), kept([arthur]));
    await h.render();
    expect(h.read()).toMatchObject({ first: "arthur", offline: true, fromCache: true });
  });

  it("stops waiting for a server that refuses its bots", async () => {
    const h = start();
    await h.set(h.shown(atelier), { ...NOTHING, failed: true });
    await h.render();
    expect(h.read()).toMatchObject({ first: null, loading: false });
  });

  it("forgets the photo of a bot the server now shows as a drawn character", async () => {
    const h = start();
    const pictured: Bot = { ...romane, picture: { kind: "image", file: "avatar.png" } };
    await h.set(h.shown(atelier), kept([arthur, pictured]));
    await h.render();
    expect(fixture.forgetBotPhoto).not.toHaveBeenCalled();
    await h.set(h.shown(atelier), sent([arthur, pictured]));
    expect(fixture.forgetBotPhoto.mock.calls).toEqual([
      [{ environmentId: atelier, botId: arthur.id }],
    ]);
  });
});
