import { DesignElementId, type DesignElement, type DesignOperation } from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import { designChildren, followDesign, withDesignOperations } from "./design.ts";

const id = (value: string) => DesignElementId.make(value);
const element = (name: string, parentId: string | null, version = 1): DesignElement => ({
  id: id(name),
  parentId: parentId === null ? null : id(parentId),
  order: "a0",
  type: parentId === null ? "page" : "frame",
  version,
  props: { name },
});
const snapshot = (
  elements: ReadonlyArray<DesignElement>,
  part: { first?: boolean; last?: boolean; revision?: number; batches?: string[] } = {},
) =>
  ({
    type: "snapshot",
    format: 1,
    revision: part.revision ?? 1,
    elements,
    first: part.first ?? true,
    last: part.last ?? true,
    ...(part.batches && { batches: part.batches }),
  }) as const;
const nothing = { file: null, arriving: [] };

describe("followDesign", () => {
  it("shows a file sent in parts only once it is whole", () => {
    const page = element("page", null);
    const started = followDesign(nothing, snapshot([page], { last: false }));
    expect(started.file).toBeNull();
    const whole = followDesign(started, snapshot([element("frame", "page")], { first: false }));
    expect([...whole.file!.elements.keys()]).toEqual(["page", "frame"]);
  });

  it("keeps the object of what did not change, through a change and a whole new file", () => {
    const [page, still, moved] = [
      element("page", null),
      element("a", "page"),
      element("b", "page"),
    ];
    const start = followDesign(nothing, snapshot([page, still, moved]));
    const changed = followDesign(start, {
      type: "changed",
      revision: 2,
      batchId: "batch",
      by: { type: "owner" },
      at: "2026-12-29T00:00:00.000Z",
      elements: [element("b", "page", 2)],
      deleted: [],
    });
    expect(changed.file!.elements.get("a")).toBe(still);
    expect(changed.file!.batches).toEqual(["batch"]);
    expect(changed.file!.elements.get("b")).not.toBe(moved);
    // After a cut the server sends everything again, as new objects.
    const again = followDesign(
      changed,
      snapshot([element("page", null), element("a", "page"), element("b", "page", 3)], {
        revision: 3,
      }),
    );
    expect(again.file!.elements.get("a")).toBe(still);
    expect(again.file!.elements.get("b")!.version).toBe(3);
    expect(again.file!.batches).toEqual(["batch"]);
    // It names those that came in during the cut.
    const named = followDesign(again, snapshot([page], { batches: ["batch", "during"] }));
    expect(named.file!.batches).toEqual(["batch", "during"]);
  });
});

it("shows a batch as the server will save it, versions included", () => {
  const file = new Map(
    [element("page", null), element("a", "page"), element("inside", "a")].map((each) => [
      String(each.id),
      each,
    ]),
  );
  const operations: ReadonlyArray<DesignOperation> = [
    {
      type: "create",
      id: id("b"),
      parentId: id("page"),
      order: "a1",
      elementType: "frame",
      props: {},
    },
    { type: "update", id: id("page"), expectedVersion: 1, props: { name: "Home" } },
    { type: "move", id: id("page"), expectedVersion: 1, parentId: null, order: "a5" },
    { type: "delete", id: id("a"), expectedVersion: 1, seenRevision: 1 },
  ];
  const after = withDesignOperations(file, operations);
  expect(designChildren(after, "page").map((child) => child.id)).toEqual(["b"]);
  expect(after.has("inside")).toBe(false);
  expect(after.get("page")).toMatchObject({ version: 2, order: "a5", props: { name: "Home" } });
});

it("keeps a deleted component for the copies that show it, unless they go with it", () => {
  const component = { ...element("card", "page"), props: { name: "card", role: "component" } };
  const copy = { ...element("copy", "page"), type: "instance", props: { component: "card" } };
  const file = new Map(
    [element("page", null), component, element("title", "card"), copy].map((each) => [
      String(each.id),
      each,
    ]),
  );
  const remove = (name: string): DesignOperation => ({
    type: "delete",
    id: id(name),
    expectedVersion: 1,
    seenRevision: 1,
  });
  const after = withDesignOperations(file, [remove("card")]);
  expect(after.get("card")?.parentId).toBe("library-kept");
  expect(after.get("title")?.parentId).toBe("card");
  expect(after.get("copy")).toBe(copy);
  const both = withDesignOperations(file, [remove("copy"), remove("card")]);
  expect([...both.keys()]).toEqual(["page"]);
});
