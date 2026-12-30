import { BotGroupId, BotId, type BotLayout, EnvironmentId } from "@yunoo/contracts";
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
vi.mock("../../state/atom-registry", () => ({ appAtomRegistry: { get: () => state.shown } }));
vi.mock("../../state/bots", () => ({
  botEnvironment: { setLayout: { permissionAtom: () => "permitted" } },
  shownBotsAtom: () => "shown",
}));
vi.mock("../../state/query", () => ({ ENVIRONMENT_REQUEST_INTERRUPTED: "interrupted" }));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => async (request: { readonly input: BotLayout }) => {
    state.saved.push(request.input);
    return AsyncResult.success(null);
  },
}));

const edits = () => useBotGroupEdits(EnvironmentId.make("atelier"))!;
const names = () => state.saved.map(({ groups }) => groups.map((group) => group.name));

beforeEach(() => {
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

  it("creates, renames, moves and deletes a group", () => {
    state.typed = "  Books ";
    edits().create();
    edits().rename(design);
    edits().step(launch.id, -1);
    edits().remove(design);
    expect(names()).toEqual([
      ["Design", "Launch", "Books"],
      ["Books", "Launch"],
      ["Launch", "Design"],
      ["Launch"],
    ]);
    expect(state.saved.at(-1)?.ungrouped).toEqual(["felix"]);
  });

  it("starts from the groups as they are when the change is sent", () => {
    const opened = edits();
    const added = { id: BotGroupId.make("books"), name: "Books", botIds: [] };
    state.shown.layout = { ...before, groups: [...before.groups, added] };
    opened.step(design.id, 1);
    expect(names()).toEqual([["Launch", "Design", "Books"]]);
  });

  it("says so, and saves nothing, for a group deleted meanwhile", () => {
    const opened = edits();
    state.shown.layout = { ...before, groups: [] };
    state.typed = "Books";
    opened.rename(design);
    expect(state.alerts).toEqual(["Could not rename the group"]);
    expect(state.saved).toEqual([]);
  });

  it("refuses an empty name or one too long", () => {
    edits().create();
    state.typed = "x".repeat(65);
    edits().rename(design);
    expect(state.alerts).toEqual(["Could not create the group", "Could not rename the group"]);
    expect(state.saved).toEqual([]);
  });
});
