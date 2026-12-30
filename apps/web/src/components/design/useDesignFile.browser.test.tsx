import type { DesignFile } from "@yunoo/client-runtime/state/design";
import { withDesignOperations } from "@yunoo/client-runtime/state/design";
import {
  type DesignApplyInput,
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

import { act, render } from "../../../test/render";
import { useDesignFile } from "./useDesignFile";

const server = vi.hoisted(() => ({
  file: null as unknown,
  told: new Set<() => void>(),
  apply: async (_input: unknown): Promise<unknown> => null,
  messages: [] as Array<unknown>,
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
    ({ input }: { input: unknown }) =>
      server.apply(input),
}));
vi.mock("~/components/ui/toast", async (original) => ({
  ...(await original<object>()),
  toastManager: { add: (message: unknown) => server.messages.push(message) },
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
};

/** What the server has. The screen hears of it with `tell`. */
let file = START;
const save = (operations: ReadonlyArray<DesignOperation>) => {
  file = {
    ...file,
    revision: file.revision + 1,
    elements: withDesignOperations(file.elements, operations),
  };
};
const tell = () =>
  act(() => {
    server.file = file;
    for (const told of server.told) told();
  });
const answer = ({ operations }: DesignApplyInput) => {
  const changed = operations.flatMap((operation) => {
    const now = file.elements.get(operation.id);
    return now !== undefined &&
      "expectedVersion" in operation &&
      operation.expectedVersion !== now.version
      ? [now]
      : [];
  });
  if (changed.length > 0) {
    const error = new DesignError({
      reason: "conflict",
      message: "changed",
      elements: changed,
      gone: [],
    });
    return AsyncResult.failure(Cause.fail(error));
  }
  save(operations);
  return AsyncResult.success({ revision: file.revision, versions: {} });
};
let sent: Array<ReadonlyArray<DesignOperation>> = [];
/** Lets the first batch reach the server, which has had it wait. */
let letGo: () => void = () => {};

const [environmentId, projectId] = [EnvironmentId.make("here"), ProjectId.make("tides")];
let design: ReturnType<typeof useDesignFile>;
/** A new screen on a new server. */
const open = async () => {
  [file, server.file, server.messages, sent] = [START, START, [], []];
  const gate = new Promise<void>((resolve) => {
    letGo = resolve;
  });
  server.apply = async (input) => {
    await gate;
    sent.push((input as DesignApplyInput).operations);
    return answer(input as DesignApplyInput);
  };
  function Design() {
    design = useDesignFile(environmentId, { type: "project", projectId });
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
const slide = (name: string, x: number) =>
  act(() => {
    const { version } = shown(name);
    design.change([{ type: "update", id: id(name), expectedVersion: version, props: { x } }]);
  });
const someoneMovesPhoto = () =>
  save([
    { type: "move", id: id("Photo"), expectedVersion: 1, parentId: id("Map"), order: "a0" },
    { type: "update", id: id("Photo"), expectedVersion: 1, props: { x: 700 } },
  ]);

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
