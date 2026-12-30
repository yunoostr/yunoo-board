import type { DesignFile } from "@yunoo/client-runtime/state/design";
import { withDesignOperations } from "@yunoo/client-runtime/state/design";
import {
  type DesignApplyInput,
  type DesignApplyResult,
  type DesignElement,
  DesignElementId,
  DesignError,
  type DesignOperation,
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
    ].map((each) => [each.id, each]),
  ),
  batches: [],
};

/** What the server has. The screen hears of it with `tell`. */
let file = START;
const save = (operations: ReadonlyArray<DesignOperation>, batchId = "someone") => {
  file = {
    ...file,
    revision: file.revision + 1,
    elements: withDesignOperations(file.elements, operations),
    batches: [...file.batches, batchId],
  };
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
      operation.expectedVersion !== now.version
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
const undo = () => act(() => void design.turn("undo"));
const someoneMovesPhoto = () => {
  const { version } = file.elements.get("Photo")!;
  save([
    { type: "move", id: id("Photo"), expectedVersion: version, parentId: id("Map"), order: "a0" },
    { type: "update", id: id("Photo"), expectedVersion: version, props: { x: 700 } },
  ]);
};

it("does not send what was arranged on top of a refused change", async () => {
  await open();
  await move("Photo", "page", false);
  await move("Photo", "Home", false);
  someoneMovesPhoto();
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
  someoneMovesPhoto();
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
  someoneMovesPhoto();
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
  someoneMovesPhoto();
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
