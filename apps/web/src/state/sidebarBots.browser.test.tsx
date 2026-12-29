import { RegistryContext } from "@effect/atom-react";
import type { ShownBots } from "@yunoo/client-runtime/state/shown-bots";
import type { EnvironmentConnectionSummary } from "@yunoo/client-runtime/state/presentation";
import { type Bot, BotId, EnvironmentId } from "@yunoo/contracts";
import { AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../test/render";

const LAPTOP = EnvironmentId.make("laptop");
const SERVER = EnvironmentId.make("server");
const shown = vi.hoisted(() => ({ current: {} as Record<string, object> }));
vi.mock(import("@yunoo/client-runtime/state/shown-bots"), async (original) => {
  const { Atom } = await import("effect/reactivity");
  const family = (id: EnvironmentId) => Atom.make(() => shown.current[id] as ShownBots);
  return { ...(await original()), createShownBotsAtomFamily: (() => family) as never };
});

import { botEnvironment, useKnownBots, useSidebarBots } from "./bots";
import { environmentSummaries } from "./presentation";
import { primaryEnvironmentIdAtom } from "./primaryEnvironment";
import { environmentQueryDataAtom } from "./query";

const bot = (id: string) => ({ id: BotId.make(id), name: id }) as Bot;
const nothing: ShownBots = { bots: null, layout: null, kept: false, live: false, failed: false };
const machine = (
  environmentId: EnvironmentId,
  connectionState: EnvironmentConnectionSummary["connectionState"],
  fields: Partial<EnvironmentConnectionSummary> = {},
): EnvironmentConnectionSummary => ({
  environmentId,
  environmentLabel: environmentId,
  displayUrl: "",
  isEnabled: true,
  isPinned: false,
  connectionState,
  connectionError: null,
  connectionErrorTraceId: null,
  ...fields,
});

function Probe() {
  const { entries, lists, waiting, unanswered, notes, nobody } = useSidebarBots();
  return (
    <p>
      {JSON.stringify({
        bots: entries.map((entry) => `${entry.environmentId}/${entry.bot.id}`),
        away: lists.filter((list) => list.away).map((list) => list.environmentId),
        waiting: waiting.map((entry) => entry.key),
        unanswered: unanswered.map((entry) => entry.key),
        notes: notes.map((note) => `${note.kind}:${note.key}`),
        nobody,
      })}
    </p>
  );
}

const read = async (
  environments: ReadonlyArray<EnvironmentConnectionSummary>,
  bots: Record<string, ShownBots>,
  primary: EnvironmentId | null = SERVER,
) => {
  shown.current = bots;
  const registry = AtomRegistry.make({
    initialValues: [
      [environmentSummaries.environmentsAtom, environments],
      [primaryEnvironmentIdAtom, primary],
    ],
  });
  await using screen = await render(
    <RegistryContext value={registry}>
      <Probe />
    </RegistryContext>,
  );
  return JSON.parse(screen.container.textContent) as object;
};

const quiet = { away: [], waiting: [], unanswered: [], notes: [], nobody: false };

it("waits for the app's own server before it says anything", async () => {
  expect(await read([], {}, null)).toEqual({
    ...quiet,
    bots: [],
    waiting: ["primary"],
    unanswered: ["primary"],
  });
});

it("lists the kept bots of each machine under it, and says which one is away", async () => {
  expect(
    await read([machine(SERVER, "connecting"), machine(LAPTOP, "reconnecting")], {
      server: { ...nothing, kept: true, bots: [bot("ada")] },
      laptop: { ...nothing, kept: true, bots: [bot("bob")] },
    }),
  ).toEqual({
    ...quiet,
    bots: ["server/ada", "laptop/bob"],
    away: ["laptop"],
    unanswered: ["server"],
    notes: ["away:laptop"],
  });
});

it("says there is nobody only when no machine is left to answer", async () => {
  const none = { ...nothing, bots: [], live: true };
  const both = (laptop: EnvironmentConnectionSummary, bots: ShownBots) =>
    read([machine(SERVER, "connected"), laptop], { server: none, laptop: bots });
  expect(await both(machine(LAPTOP, "connected"), none)).toMatchObject({ nobody: true });
  expect(await both(machine(LAPTOP, "connecting"), nothing)).toMatchObject({
    nobody: false,
    waiting: ["laptop"],
  });
  expect(await both(machine(LAPTOP, "offline"), nothing)).toMatchObject({
    nobody: false,
    notes: ["hidden:laptop"],
  });
  expect(await both(machine(LAPTOP, "connected"), { ...nothing, failed: true })).toMatchObject({
    nobody: false,
    notes: ["failed:laptop"],
  });
  // A machine that is often offline does not hold the others back.
  expect(
    await both(machine(LAPTOP, "reconnecting", { isExpectedOffline: true }), nothing),
  ).toMatchObject({ nobody: true, notes: [] });
});

it("opens the kept bots of a machine that is often offline while it still connects", async () => {
  const laptop = { laptop: { ...nothing, kept: true, bots: [bot("bob")] } };
  const often = { isExpectedOffline: true };
  expect(await read([machine(LAPTOP, "connecting", often)], laptop)).toMatchObject({
    bots: ["laptop/bob"],
    away: [],
  });
  expect(await read([machine(LAPTOP, "reconnecting", often)], laptop)).toMatchObject({
    away: ["laptop"],
    notes: ["away:laptop"],
  });
});

it("shows nothing of a machine that was turned off in the settings", async () => {
  expect(
    await read([machine(SERVER, "connected", { isEnabled: false })], {
      server: { ...nothing, bots: [bot("ada")] },
    }),
  ).toEqual({ ...quiet, bots: [] });
});

function KnownProbe() {
  const { entries, read: lists } = useKnownBots();
  return <p>{JSON.stringify({ bots: entries.map(({ bot: { id } }) => id), read: lists })}</p>;
}

it("knows a deleted bot only from a machine whose own list is there", async () => {
  shown.current = {
    server: { ...nothing, bots: [], live: true },
    laptop: { ...nothing, kept: true, bots: [bot("bob")] },
  };
  const listOf = (environmentId: EnvironmentId) =>
    environmentQueryDataAtom(botEnvironment.list({ environmentId, input: {} }));
  const registry = AtomRegistry.make({
    initialValues: [
      [
        environmentSummaries.environmentsAtom,
        [machine(SERVER, "connected"), machine(LAPTOP, "connected")],
      ],
      [environmentSummaries.connectedEnvironmentIdsAtom, [SERVER, LAPTOP]],
      [primaryEnvironmentIdAtom, SERVER],
      // An empty list says that a bot is gone; one that did not come, or failed, says nothing.
      [listOf(SERVER), []],
      [listOf(LAPTOP), null],
    ],
  });
  await using screen = await render(
    <RegistryContext value={registry}>
      <KnownProbe />
    </RegistryContext>,
  );
  expect(JSON.parse(screen.container.textContent)).toEqual({ bots: ["bob"], read: ["server"] });
});
