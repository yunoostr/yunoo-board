/**
 * What takes a group away while the change before it is on its way: the outbox against the server's
 * own rules. The one before is refused, so what it took out of the group is still in it.
 */
import { withDesignOperations } from "@yunoo/client-runtime/state/design";
import { designStep } from "@yunoo/client-runtime/state/design-history";
import { DesignError, type DesignOperation, type DesignProps, ProjectId } from "@yunoo/contracts";
import * as Result from "effect/Result";
import { expect, it } from "vite-plus/test";

import { type DesignNode, planDesignBatch } from "../../../../server/src/design/designBatch";
import { fileOf, treeOf } from "../../../test/designFile";
import { deleteAll, holdTogether, ungroup } from "./designArrange";
import { type DesignSendOutcome, makeDesignOutbox } from "./designOutbox";
import type { DesignTree } from "./designTree";

const target = { type: "project", projectId: ProjectId.make("project") } as const;
const box = (x: number) => ({ x, y: 0, width: 100, height: 50 });
const FILE = fileOf(
  ["group", "page", "group", {}],
  ["x", "group", "rectangle", box(0)],
  ["y", "group", "rectangle", box(200)],
  ["z", "page", "rectangle", box(400)],
  ["beside", "page", "rectangle", box(600)],
);
const frame = (id: string) => ({ id, type: "frame", props: { name: id } }) as const;

/** A server that has `FILE`, at revision 1. */
function makeServer() {
  const nodes = new Map<string, DesignNode>();
  const props = new Map<string, DesignProps>();
  let revision = 0;
  const apply = (operations: ReadonlyArray<DesignOperation>): DesignSendOutcome => {
    const now = "2026-01-01T00:00:00.000Z";
    const plan = planDesignBatch({ nodes, props, operations, revision: revision + 1, now });
    if (Result.isFailure(plan)) {
      const { reason } = plan.failure;
      return { type: "refused", error: new DesignError({ reason, message: reason }) };
    }
    revision++;
    for (const node of plan.success.nodes) nodes.set(node.id, node);
    for (const [id, changed] of plan.success.props) props.set(id, changed);
    return { type: "saved", result: { revision, versions: {} } };
  };
  const created = apply(
    [...FILE.values()].map(({ id, parentId, order, type, props }) => ({
      type: "create",
      id,
      parentId,
      order,
      elementType: type,
      props,
    })),
  );
  expect(created.type).toBe("saved");
  const drawing = () =>
    [...nodes.values()]
      .filter(({ deletedAt }) => deletedAt === null)
      .map(({ id, parentId }) => `${id} in ${parentId}`);
  return { apply, drawing };
}

it.each<[string, (tree: DesignTree) => ReadonlyArray<DesignOperation>]>([
  ["ungrouping", (tree) => ungroup(tree, ["group"], 1)],
  [
    "putting the last one in a frame",
    (tree) => holdTogether(tree, ["y", "beside"], frame("other"), 1),
  ],
  ["deleting the last one", (tree) => deleteAll(tree, ["y"], 1)],
])("deletes nothing that a refused change had taken out: %s", async (_, gesture) => {
  const server = makeServer();
  const drawn = server.drawing();
  // Someone else moves one of the two that are about to go into a frame.
  const z = FILE.get("z")!;
  server.apply([{ type: "update", id: z.id, expectedVersion: z.version, props: { x: 500 } }]);

  const outbox = makeDesignOutbox();
  const refused: Array<string> = [];
  const connected = Promise.withResolvers<void>();
  let elements = FILE;
  const send = (name: string, operations: ReadonlyArray<DesignOperation>) => {
    const before = elements;
    elements = withDesignOperations(before, operations);
    outbox.send(
      {
        operations,
        restored: [],
        step: designStep(before, elements),
        isOnTop: false,
        onRefused: () => refused.push(name),
      },
      {
        target,
        file: { format: 1, revision: 1, elements: FILE, batches: [] },
        apply: async (input) => {
          await connected.promise;
          return server.apply(input.operations);
        },
      },
    );
  };
  send("frame", holdTogether(treeOf(elements), ["x", "z"], frame("new"), 1));
  expect(elements.get("x")!.parentId).toBe("new");
  send("gesture", gesture(treeOf(elements)));
  expect(elements.has("group")).toBe(false);
  connected.resolve();

  const unanswered = () => outbox.pending().filter(({ revision }) => revision === null);
  await expect.poll(unanswered).toEqual([]);
  expect(server.drawing()).toEqual(drawn);
  expect(refused).toEqual(["frame", "gesture"]);
});
