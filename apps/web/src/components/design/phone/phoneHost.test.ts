import { DesignElementId, type DesignElement } from "@yunoo/contracts";
import type { DesignPhoneCommand } from "@yunoo/shared/designPhone";
import * as Base64 from "effect/encoding/Base64";
import { expect, it, vi } from "vite-plus/test";

import { phoneHost } from "./phoneHost";

const element = (id: string, version = 1): DesignElement => ({
  id: DesignElementId.make(id),
  parentId: null,
  order: "a0",
  type: "page",
  version,
  props: {},
});
const open = () => {
  const post = vi.fn<(message: string) => void>();
  const onFile = vi.fn<(asset: string, bytes: Uint8Array<ArrayBuffer>) => void>();
  const host = phoneHost(post, onFile);
  const tell = (command: DesignPhoneCommand) => host.receive(JSON.stringify(command));
  const draw = (
    elements: ReadonlyArray<DesignElement>,
    part: { isWhole?: boolean; isLast?: boolean; deleted?: ReadonlyArray<string> } = {},
  ) => tell({ type: "drawing", isWhole: false, isLast: true, deleted: [], elements, ...part });
  return { host, post, onFile, tell, draw };
};

it("shows a drawing sent in parts once it is whole, and draws again only what changed", () => {
  const { host, draw } = open();
  draw([element("a")], { isWhole: true, isLast: false });
  expect(host.state().elements).toBeNull();
  draw([element("b"), element("c")]);
  const before = host.state().elements!;
  expect([...before.keys()]).toEqual(["a", "b", "c"]);
  draw([element("a"), element("b", 2)], { deleted: ["c"] });
  const after = host.state().elements!;
  expect([...after.keys()]).toEqual(["a", "b"]);
  expect(after.get("a")).toBe(before.get("a"));
  expect(after.get("b")!.version).toBe(2);
});

it("puts a file together from its parts, and drops one that was cut", () => {
  const { onFile, tell } = open();
  const asset = "a".repeat(64);
  const [one, two] = [new Uint8Array([1, 2, 3]), new Uint8Array([4, 5])];
  const send = (part: number, bytes: Uint8Array) =>
    tell({ type: "file", asset, part, parts: 2, data: Base64.encode(bytes) });
  send(1, two);
  send(0, one);
  send(0, one);
  expect(onFile).not.toHaveBeenCalled();
  send(1, two);
  expect(onFile).toHaveBeenCalledExactlyOnceWith(asset, new Uint8Array([1, 2, 3, 4, 5]));
});

it("takes nothing it does not know, and says so", () => {
  const { host, post } = open();
  const before = host.state();
  host.receive('{"type":"open","url":"https://example.com"}');
  host.receive("not json");
  expect(host.state()).toBe(before);
  expect(post).toHaveBeenCalledTimes(2);
  expect(JSON.parse(post.mock.calls[0]![0])).toMatchObject({ type: "failed", isOver: true });
});
