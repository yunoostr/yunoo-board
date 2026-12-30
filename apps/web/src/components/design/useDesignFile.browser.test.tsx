import type { DesignFile } from "@yunoo/client-runtime/state/design";
import { withDesignOperations } from "@yunoo/client-runtime/state/design";
import {
  type DesignApplyInput,
  type DesignApplyResult,
  type DesignElement,
  DesignElementId,
  DesignError,
  type DesignOperation,
  type DesignProps,
  EnvironmentId,
  ProjectId,
} from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { useSyncExternalStore } from "react";
import { expect, it, vi } from "vite-plus/test";

import type { toastManager } from "~/components/ui/toast";

import { act, render } from "../../../test/render";
import { useDesignFile } from "./useDesignFile";

type Answer = AsyncResult.AsyncResult<DesignApplyResult, DesignError>;
const server = vi.hoisted(() => ({
  file: null as DesignFile | null,
  told: new Set<() => void>(),
  apply: null as ((input: DesignApplyInput) => Promise<Answer>) | null,
  messages: [] as Array<Parameters<typeof toastManager.add>[0]>,
}));
vi.mock("~/state/design", () => ({ designEnvironment: { file: () => "file", apply: "apply" } }));
vi.mock("~/state/query", async (original) => ({
  ...(await original<object>()),
  useEnvironmentQuery: () => ({
    data: useSyncExternalStore(
      (told) => {
        server.told.add(told);
        return () => server.told.delete(told);
      },
      () => server.file,
    ),
    failure: null,
    error: null,
    refresh: () => {},
  }),
}));
vi.mock("~/state/use-atom-command", () => ({
  useAtomCommand:
    () =>
    ({ input }: { input: DesignApplyInput }) =>
      server.apply!(input),
}));
vi.mock("~/components/ui/toast", async (original) => ({
  ...(await original<object>()),
  toastManager: {
    add: (message: Parameters<typeof toastManager.add>[0]) => server.messages.push(message),
  },
}));

const id = DesignElementId.make;
const element = (name: string, type: string, parentId: string | null): DesignElement => ({
  id: id(name),
  parentId: parentId === null ? null : id(parentId),
  order: "a0",
  type,
  version: 1,
  props: { name, x: 0 },
});
const START: DesignFile = {
  format: 1,
  revision: 1,
  elements: new Map(
    [
      element("page", "page", null),
      element("Home", "frame", "page"),
      element("Map", "frame", "page"),
      element("Photo", "rectangle", "Home"),
      element("Tide", "rectangle", "Home"),
      element("Note", "text", "Home"),
    ].map((each) => [each.id, each]),
  ),
  batches: [],
};

/** What the server has. The screen hears of it with `tell`. */
let file = START;
/** The revision each element changed in last. */
let changedIn = new Map<string, number>();
const save = (operations: ReadonlyArray<DesignOperation>, batchId = "someone") => {
  file = {
    ...file,
    revision: file.revision + 1,
    elements: withDesignOperations(file.elements, operations),
    batches: [...file.batches, batchId],
  };
  for (const operation of operations) changedIn.set(operation.id, file.revision);
};
const tell = () =>
  act(() => {
    server.file = file;
    for (const told of server.told) told();
  });
const refuse = (reason: DesignError["reason"], elements: ReadonlyArray<DesignElement>): Answer =>
  AsyncResult.failure(Cause.fail(new DesignError({ reason, message: reason, elements, gone: [] })));
const answer = ({ operations, batchId }: DesignApplyInput): Answer => {
  const changed = operations.flatMap((operation) => {
    const now = file.elements.get(operation.id);
    return now !== undefined &&
      "expectedVersion" in operation &&
      (operation.expectedVersion !== now.version ||
        (operation.type === "delete" &&
          (changedIn.get(operation.id) ?? 1) > operation.seenRevision))
      ? [now]
      : [];
  });
  if (changed.length > 0) return refuse("conflict", changed);
  save(operations, batchId);
  return AsyncResult.success({ revision: file.revision, versions: {} });
};
let sent: Array<ReadonlyArray<DesignOperation>> = [];
let gate = Promise.resolve();
/** Lets the batches reach the server, which has had them wait. */
let letGo: () => void = () => {};
const hold = () => {
  gate = new Promise<void>((resolve) => {
    letGo = resolve;
  });
};

const [environmentId, projectId] = [EnvironmentId.make("here"), ProjectId.make("tides")];
let design: ReturnType<typeof useDesignFile>;
let opened = 0;
/** A new screen on a new server, which has the first batch wait. */
const open = async () => {
  [file, server.file, server.messages, sent] = [START, START, [], []];
  changedIn = new Map();
  hold();
  server.apply = async (input) => {
    await gate;
    sent.push(input.operations);
    return answer(input);
  };
  const fileKey = `file ${++opened}`;
  function Design() {
    design = useDesignFile(environmentId, { type: "project", projectId }, fileKey);
    return null;
  }
  await render(<Design />);
};
const shown = (name: string) => design.elements!.get(name)!;
/** Made on what the screen shows, as every gesture is. */
const move = (name: string, to: string, isOnTop?: boolean) =>
  act(() => {
    const { version, order } = shown(name);
    const operation = { type: "move", id: id(name), expectedVersion: version } as const;
    design.change([{ ...operation, parentId: id(to), order }], isOnTop);
  });
const slide = (name: string, x: number, isOnTop?: boolean) =>
  act(() => {
    const { version } = shown(name);
    design.change(
      [{ type: "update", id: id(name), expectedVersion: version, props: { x } }],
      isOnTop,
    );
  });
const set = (name: string, props: DesignProps) =>
  act(() => {
    const { version } = shown(name);
    design.change([{ type: "update", id: id(name), expectedVersion: version, props }]);
  });
const draw = (name: string) =>
  act(() => {
    const operation = { type: "create", id: id(name), parentId: id("page"), order: "a5" } as const;
    design.change([{ ...operation, elementType: "rectangle", props: { x: 5 } }]);
  });
const remove = (name: string) =>
  act(() => {
    const { version } = shown(name);
    const seenRevision = design.file!.revision;
    design.change([{ type: "delete", id: id(name), expectedVersion: version, seenRevision }]);
  });
const undo = () => act(() => void design.turn("undo"));
const someoneMoves = (name: string) => {
  const { version } = file.elements.get(name)!;
  save([
    { type: "move", id: id(name), expectedVersion: version, parentId: id("Map"), order: "a0" },
    { type: "update", id: id(name), expectedVersion: version, props: { x: 700 } },
  ]);
};

it("does not send what was arranged on top of a refused change", async () => {
  await open();
  await move("Photo", "page", false);
  await move("Photo", "Home", false);
  someoneMoves("Photo");
  letGo();
  await expect.poll(() => server.messages.length).toBe(1);
  await expect.poll(() => shown("Photo").version).toBe(1);
  expect(sent).toHaveLength(1);
  expect(file.elements.get("Photo")).toMatchObject({ parentId: "Map", props: { x: 700 } });
  await tell();
  expect(shown("Photo")).toMatchObject({ parentId: "Map", version: 2 });
  // What is made on what the person now sees goes.
  await move("Photo", "Home", false);
  await expect.poll(() => file.elements.get("Photo")!.parentId).toBe("Home");
  expect(server.messages).toHaveLength(1);
});

it("does not send a gesture of the canvas made on top of a refused change either", async () => {
  await open();
  await move("Photo", "page", false);
  await slide("Photo", 40);
  // Neither does what goes into an element whose own change was refused.
  await move("Tide", "Photo", false);
  someoneMoves("Photo");
  letGo();
  await expect.poll(() => server.messages.length).toBe(1);
  await expect.poll(() => shown("Tide").parentId).toBe("Home");
  expect(sent).toHaveLength(1);
  expect(file.elements.get("Photo")).toMatchObject({ parentId: "Map", props: { x: 700 } });
  expect(server.messages).toHaveLength(1);
});

it("still sends what has nothing to do with it, in order", async () => {
  await open();
  await move("Photo", "page", false);
  await slide("Tide", 40);
  await move("Photo", "Home", false);
  await slide("Tide", 80);
  someoneMoves("Photo");
  letGo();
  await expect.poll(() => file.elements.get("Tide")!.props.x).toBe(80);
  expect(sent.map(([operation]) => operation!.id)).toEqual(["Photo", "Tide", "Tide"]);
  expect(file.elements.get("Photo")!.parentId).toBe("Map");
  expect(server.messages).toHaveLength(1);
});

it("does not send what was made on a change refused once it was put on top", async () => {
  await open();
  await slide("Photo", 40);
  await slide("Photo", 80);
  save([{ type: "update", id: id("Photo"), expectedVersion: 1, props: { x: 700 } }]);
  server.apply = async (input) => {
    await gate;
    sent.push(input.operations);
    // Sent again under another id, the first one is refused for good.
    return sent.length === 2 ? refuse("storage", []) : answer(input);
  };
  letGo();
  await expect.poll(() => server.messages.length).toBe(1);
  await expect.poll(() => shown("Photo").version).toBe(1);
  expect(sent).toHaveLength(2);
  expect(file.elements.get("Photo")!.props.x).toBe(700);
});

it("does not undo further on top of a refused undo, and keeps both to undo", async () => {
  await open();
  letGo();
  await slide("Photo", 40);
  await slide("Photo", 80);
  await expect.poll(() => file.elements.get("Photo")!.version).toBe(3);
  await tell();
  hold();
  await undo();
  await undo();
  expect(shown("Photo").props.x).toBe(0);
  expect(design.canUndo).toBe(false);
  save([{ type: "update", id: id("Photo"), expectedVersion: 3, props: { x: 700 } }]);
  letGo();
  await expect.poll(() => server.messages.length).toBe(1);
  await expect.poll(() => shown("Photo").props.x).toBe(80);
  expect(sent).toHaveLength(3);
  expect(file.elements.get("Photo")!.props.x).toBe(700);
  expect(design.canUndo).toBe(true);
  expect(design.canRedo).toBe(false);
});

it("counts a change once when its news comes before its answer", async () => {
  await open();
  letGo();
  hold();
  let answerFirst: () => void = () => {};
  server.apply = async (input) => {
    sent.push(input.operations);
    const result = answer(input);
    if (sent.length === 1) await new Promise<void>((resolve) => (answerFirst = resolve));
    return result;
  };
  await slide("Photo", 1);
  await expect.poll(() => sent.length).toBe(1);
  await tell();
  expect(shown("Photo").version).toBe(2);
  // The arrow key is held: the next step comes before the answer.
  await slide("Photo", 2, false);
  answerFirst();
  await expect.poll(() => file.elements.get("Photo")!.props.x).toBe(2);
  expect(sent[1]).toMatchObject([{ expectedVersion: 2 }]);
  expect(server.messages).toHaveLength(0);
});

it("keeps the texts and the settings that were made on a refused change", async () => {
  const typed = { runs: { base: { order: "a0", text: "High tide at six" } } };
  await open();
  await move("Note", "page", false);
  await set("Note", { name: "Harbour" });
  // Turned, a text that grows moves too: that place does not go along.
  await set("Note", { ...typed, width: 90, x: 33 });
  await slide("Note", 40);
  await remove("Note");
  someoneMoves("Note");
  letGo();
  await expect.poll(() => file.elements.get("Note")!.props.width).toBe(90);
  await expect.poll(() => shown("Note").props.runs).toEqual(typed.runs);
  expect(file.elements.get("Note")).toMatchObject({
    parentId: "Map",
    props: { ...typed, name: "Harbour", x: 700 },
  });
  expect(server.messages).toHaveLength(1);
  expect(JSON.stringify(server.messages)).toContain("Several changes were not kept");
  // What was not kept is not to undo either.
  await tell();
  await undo();
  await undo();
  await expect.poll(() => file.elements.get("Note")!.props.name).toBe("Note");
  expect(file.elements.get("Note")).toMatchObject({ parentId: "Map", props: { x: 700 } });
  expect(design.canUndo).toBe(false);
});

it("says nothing more of what was set on a drawing that the server refused", async () => {
  await open();
  server.apply = async (input) => {
    await gate;
    sent.push(input.operations);
    return refuse("invalid", []);
  };
  await draw("Buoy");
  await set("Buoy", { name: "Red buoy" });
  letGo();
  await expect.poll(() => server.messages.length).toBe(1);
  await expect.poll(() => design.elements!.has("Buoy")).toBe(false);
  expect(sent).toHaveLength(1);
  expect(design.canUndo).toBe(false);
});

it("deletes what was drawn here though a bot worked elsewhere meanwhile", async () => {
  await open();
  await draw("Buoy");
  await slide("Buoy", 40);
  await remove("Buoy");
  save([{ type: "update", id: id("Tide"), expectedVersion: 1, props: { x: 700 } }]);
  letGo();
  await expect.poll(() => file.elements.has("Buoy")).toBe(false);
  expect(sent).toHaveLength(4);
  expect(file.elements.get("Tide")!.props.x).toBe(700);
  expect(server.messages).toHaveLength(0);
});

it("does not delete what a bot changed after it was drawn here", async () => {
  await open();
  letGo();
  await draw("Buoy");
  await expect.poll(() => file.elements.has("Buoy")).toBe(true);
  hold();
  await slide("Tide", 40);
  await remove("Buoy");
  save([{ type: "update", id: id("Buoy"), expectedVersion: 1, props: { name: "Red buoy" } }]);
  letGo();
  await expect.poll(() => server.messages.length).toBe(1);
  expect(file.elements.get("Buoy")!.props.name).toBe("Red buoy");
  expect(sent).toHaveLength(3);
});

it("does not delete a frame with what a refused move had taken out of it", async () => {
  await open();
  await move("Photo", "Map", false);
  await remove("Home");
  expect(design.elements!.has("Home")).toBe(false);
  save([{ type: "update", id: id("Photo"), expectedVersion: 1, props: { name: "Harbour" } }]);
  letGo();
  await expect.poll(() => server.messages.length).toBe(1);
  await expect.poll(() => design.elements!.has("Home")).toBe(true);
  expect(sent).toHaveLength(1);
  expect(JSON.stringify(server.messages)).toContain("Several changes were not kept");
  expect(file.elements.get("Photo")).toMatchObject({
    parentId: "Home",
    props: { name: "Harbour" },
  });
});

it("does not write a place in another holder than the one it was made in", async () => {
  await open();
  await slide("Photo", 40);
  await set("Note", { name: "Tides" });
  someoneMoves("Photo");
  someoneMoves("Note");
  letGo();
  await expect.poll(() => file.elements.get("Note")!.props.name).toBe("Tides");
  expect(file.elements.get("Photo")).toMatchObject({ parentId: "Map", props: { x: 700 } });
  expect(server.messages).toHaveLength(1);
});
