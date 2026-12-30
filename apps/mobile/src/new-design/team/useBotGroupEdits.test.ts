import type { ShownSpaces } from "@yunoo/client-runtime/state/spaces";
import {
  BotGroupId,
  BotId,
  type BotLayout,
  EnvironmentId,
  SPACE_COLORS,
  SpaceId,
} from "@yunoo/contracts";
import { AsyncResult } from "effect/reactivity";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type * as Dialog from "../../components/ui/Dialog";
import { useBotGroupEdits } from "./useBotGroupEdits";

const design = { id: BotGroupId.make("design"), name: "Design" };
const launch = { id: BotGroupId.make("launch"), name: "Launch" };
const before: BotLayout = {
  ungrouped: [],
  groups: [
    { ...design, botIds: [BotId.make("felix")] },
    { ...launch, botIds: [] },
  ],
};

const state = vi.hoisted(() => ({
  shown: { live: true, bots: [], layout: null as BotLayout | null },
  permitted: true,
  typed: "",
  saved: [] as BotLayout[],
  alerts: [] as string[],
}));

vi.mock("@effect/atom-react", () => ({
  useAtomValue: (atom: "shown" | "permitted") => state[atom],
}));
vi.mock("gt-react-native", () => ({
  msg: (first: string | object) =>
    Array.isArray(first) ? first.join("") : typeof first === "string" ? first : String,
}));
vi.mock("../../i18n/messages", () => ({ m: (text: string) => text }));
vi.mock("../../components/ui/Dialog", () => ({
  alert: (title: string) => void state.alerts.push(title),
  confirm: (options: Parameters<typeof Dialog.confirm>[0]) => options.onConfirm(),
  prompt: (options: Parameters<typeof Dialog.prompt>[0]) => options.onConfirm(state.typed),
}));
vi.mock("../../lib/uuid", () => ({ uuidv4: () => "new" }));
vi.mock("../../state/atom-registry", () => ({
  appAtomRegistry: { get: () => state.shown, mount: () => () => {}, subscribe: () => () => {} },
}));
vi.mock("../../state/bots", () => ({
  botEnvironment: { setLayout: { permissionAtom: () => "permitted" } },
  shownBotsAtom: () => "shown",
}));
vi.mock("../../state/query", () => ({ ENVIRONMENT_REQUEST_INTERRUPTED: "interrupted" }));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => async (request: { readonly input: BotLayout }) => {
    state.saved.push(request.input);
    return AsyncResult.success(request.input);
  },
}));

// A machine of its own for each test: what one saved is not where the next one starts.
let machine = EnvironmentId.make("atelier");
let machines = 0;
const edits = (space?: Parameters<typeof useBotGroupEdits>[1]) => useBotGroupEdits(machine, space)!;
/** Once `count` changes are saved: each one waits for the one before. */
const saved = (count: number) => vi.waitFor(() => expect(state.saved).toHaveLength(count));
const names = () => state.saved.map(({ groups }) => groups.map((group) => group.name));

beforeEach(() => {
  machines += 1;
  machine = EnvironmentId.make(`atelier-${machines}`);
  Object.assign(state, {
    shown: { live: true, bots: [], layout: before },
    permitted: true,
    typed: "",
    saved: [],
    alerts: [],
  });
});

describe("useBotGroupEdits", () => {
  it("offers nothing where the groups may not change, or are only remembered", () => {
    state.permitted = false;
    expect(edits()).toBeNull();
    state.permitted = true;
    state.shown.live = false;
    expect(edits()).toBeNull();
  });

  it("creates, renames, moves and deletes a group, each change after the one before", async () => {
    state.typed = "  Books ";
    edits().create();
    edits().rename(design);
    edits().step(launch.id, -1);
    edits().remove(design);
    await saved(4);
    expect(names()).toEqual([
      ["Design", "Launch", "Books"],
      ["Books", "Launch", "Books"],
      ["Launch", "Books", "Books"],
      ["Launch", "Books"],
    ]);
    expect(state.saved.at(-1)?.ungrouped).toEqual(["felix"]);
  });

  it("starts from the groups as they are when the change is sent", async () => {
    const opened = edits();
    const added = { id: BotGroupId.make("books"), name: "Books", botIds: [] };
    state.shown.layout = { ...before, groups: [...before.groups, added] };
    opened.step(design.id, 1);
    await saved(1);
    expect(names()).toEqual([["Launch", "Design", "Books"]]);
  });

  it("says so, and saves nothing, for a group deleted meanwhile", async () => {
    const opened = edits();
    state.shown.layout = { ...before, groups: [] };
    state.typed = "Books";
    opened.rename(design);
    await vi.waitFor(() => expect(state.alerts).toEqual(["Could not rename the group"]));
    expect(state.saved).toEqual([]);
  });

  it("refuses an empty name or one too long", () => {
    edits().create();
    state.typed = "x".repeat(65);
    edits().rename(design);
    expect(state.alerts).toEqual(["Could not create the group", "Could not rename the group"]);
    expect(state.saved).toEqual([]);
  });

  it("stays among the groups of the space it is given", async () => {
    const home = SpaceId.make("home");
    const work = SpaceId.make("work");
    const space = (id: SpaceId, isDefault: boolean) =>
      ({
        id,
        name: id,
        color: SPACE_COLORS[0],
        icon: null,
        isDefault,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      }) as const;
    const of: ShownSpaces = {
      spaces: [space(home, true), space(work, false)],
      defaultId: home,
      ofBot: new Map(),
      deleted: new Map(),
    };
    const shop = { id: BotGroupId.make("shop"), name: "Shop", botIds: [], spaceId: work };
    const press = { id: BotGroupId.make("press"), name: "Press", botIds: [], spaceId: work };
    const [first, second] = before.groups;
    state.shown.layout = { ...before, groups: [shop, first!, press, second!] };
    const inWork = () => edits({ of, id: work });
    expect(inWork().groups.map((group) => group.name)).toEqual(["Shop", "Press"]);

    // Its neighbour is the one shown next to it, not the other space's between them.
    inWork().step(press.id, -1);
    state.typed = "Books";
    inWork().create();
    await saved(2);
    const spacesOf = (layout: BotLayout) =>
      layout.groups.map((group) => [group.name, group.spaceId ?? home]);
    expect(spacesOf(state.saved[0]!).filter(([, id]) => id === work)).toEqual([
      ["Press", work],
      ["Shop", work],
    ]);
    expect(spacesOf(state.saved[1]!).filter(([, id]) => id === work)).toEqual([
      ["Press", work],
      ["Shop", work],
      ["Books", work],
    ]);
    expect(spacesOf(state.saved[1]!).filter(([, id]) => id === home)).toEqual([
      ["Design", home],
      ["Launch", home],
    ]);
  });
});
