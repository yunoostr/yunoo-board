import { assert, it } from "@effect/vitest";
import { type DesignElement, DesignElementId, type DesignEvent, ThreadId } from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import { DesignFiles } from "./DesignFiles.ts";
import { designPagesOf } from "./designPages.ts";

const element = (id: string, name?: string, parentId: string | null = null): DesignElement => ({
  id: DesignElementId.make(id),
  parentId: parentId === null ? null : DesignElementId.make(parentId),
  order: "a0",
  type: parentId === null ? "page" : "text",
  version: 1,
  props: name === undefined ? {} : { name },
});
const part = (
  elements: ReadonlyArray<DesignElement>,
  { first = true, last = true } = {},
): DesignEvent => ({ type: "snapshot", format: 1, revision: 1, elements, first, last });
const change = (
  elements: ReadonlyArray<DesignElement>,
  deleted: ReadonlyArray<string> = [],
): DesignEvent => ({
  type: "changed",
  revision: 2,
  batchId: "batch",
  by: { type: "owner" },
  at: "2026-12-31T08:00:00.000Z",
  elements,
  deleted: deleted.map((id) => DesignElementId.make(id)),
});

it.effect("tells the pages of a file, and again only when one of them changes", () =>
  Effect.gen(function* () {
    const events = [
      part([element("home", " Home "), element("title", "Title", "home")], { last: false }),
      part([element("menu")], { first: false }),
      change([element("title", "Other", "home")]),
      change([element("home", "Home"), element("title", "Title", "home")]),
      change([element("menu", "Menu")]),
      change([], ["title"]),
      change([], ["home"]),
      part([element("new")]),
    ];
    const service = yield* DesignFiles.pipe(
      Effect.provide(Layer.mock(DesignFiles)({ events: () => Stream.fromIterable(events) })),
    );
    const told = yield* designPagesOf(service, {
      type: "thread",
      threadId: ThreadId.make("thread"),
    }).pipe(Stream.runCollect);
    assert.deepEqual(
      told.map(({ pages }) => pages.map(({ id, name }) => [String(id), name])),
      [
        [
          ["home", "Home"],
          ["menu", null],
        ],
        [
          ["home", "Home"],
          ["menu", "Menu"],
        ],
        [["menu", "Menu"]],
        [["new", null]],
      ],
    );
  }),
);
