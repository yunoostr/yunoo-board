/**
 * Gestures of a person and of a bot in any order, on a connection that comes and goes: the outbox and
 * the history as the screen uses them, against the server's own rules. A failure names its seed.
 */
import {
  type DesignElements,
  type DesignFile,
  followDesign,
  isInDesignElement,
  withDesignOperations,
} from "@yunoo/client-runtime/state/design";
import {
  DESIGN_PLACE,
  designStep,
  isSameDesignElement,
  takeBackDesignStep,
} from "@yunoo/client-runtime/state/design-history";
import {
  type DesignApplyInput,
  type DesignApplyResult,
  type DesignElement,
  DesignElementId,
  DesignError,
  type DesignEvent,
  type DesignOperation,
  type DesignProps,
  ProjectId,
} from "@yunoo/contracts";
import * as Result from "effect/Result";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

import { type DesignNode, planDesignBatch } from "../../../../server/src/design/designBatch";
import { type DesignSendOutcome, makeDesignOutbox, type PendingBatch } from "./designOutbox";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const id = DesignElementId.make;
const target = { type: "project", projectId: ProjectId.make("project") } as const;
const AT = "2026-01-01T00:00:00.000Z";
const TYPES = ["frame", "group", "rectangle", "text", "path"];

/** The same numbers for the same seed. */
function chance(seed: number) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
  const below = (count: number) => Math.floor(next() * count);
  return { below, pick: <T>(from: ReadonlyArray<T>): T | undefined => from[below(from.length)] };
}
type Chance = ReturnType<typeof chance>;

/** What the server keeps, with the rules it goes by. */
function makeServer() {
  const nodes = new Map<string, DesignNode>();
  const props = new Map<string, DesignProps>();
  const journal = new Map<string, DesignApplyResult>();
  let revision = 0;
  const elementOf = (key: string): DesignElement => {
    const { parentId, order, type, version } = nodes.get(key)!;
    return {
      id: id(key),
      parentId: parentId === null ? null : id(parentId),
      order,
      type,
      version,
      props: props.get(key)!,
    };
  };
  const isLive = (key: string) => nodes.get(key)?.deletedAt === null;
  const live = (): DesignElements =>
    new Map([...nodes.keys()].filter(isLive).map((key) => [key, elementOf(key)]));
  const apply = (
    batchId: string,
    operations: ReadonlyArray<DesignOperation>,
    onSaved?: (
      before: DesignElements,
      after: DesignElements,
      changedIn: (key: string) => number,
    ) => void,
  ): { readonly outcome: DesignSendOutcome; readonly event?: DesignEvent } => {
    const known = journal.get(batchId);
    if (known !== undefined) return { outcome: { type: "saved", result: known } };
    const planned = planDesignBatch({ nodes, props, operations, revision: revision + 1, now: AT });
    if (Result.isFailure(planned)) {
      const refusal = planned.failure;
      const ids = refusal.reason === "conflict" ? refusal.ids : [];
      const error = new DesignError({
        reason: refusal.reason,
        message: refusal.reason,
        elements: ids.filter(isLive).map(elementOf),
        gone: ids.filter((key) => !isLive(key)).map((key) => id(key)),
      });
      return { outcome: { type: "refused", error } };
    }
    const plan = planned.success;
    const before = live();
    const revisions = new Map([...nodes].map(([key, node]) => [key, node.revision]));
    revision++;
    for (const node of plan.nodes) nodes.set(node.id, node);
    for (const [key, changed] of plan.props) props.set(key, changed);
    onSaved?.(before, live(), (key) => revisions.get(key)!);
    const result = { revision, versions: {} };
    journal.set(batchId, result);
    const touched = plan.nodes.map((node) => node.id);
    const event: DesignEvent = {
      type: "changed",
      revision,
      batchId,
      by: { type: "owner" },
      at: AT,
      elements: touched.filter(isLive).map(elementOf),
      deleted: touched.filter((key) => !isLive(key)).map((key) => id(key)),
    };
    return { outcome: { type: "saved", result }, event };
  };
  const snapshot = (): DesignEvent => ({
    type: "snapshot",
    format: 1,
    revision,
    elements: [...live().values()],
    first: true,
    last: true,
    batches: [...journal.keys()].slice(-100),
  });
  return { apply, live, snapshot, revision: () => revision };
}

let made = 0;
/** Something to do to what is seen. Null when there is nothing to do it to. */
function gesture(elements: DesignElements, { below, pick }: Chance, seenRevision: number) {
  const all = [...elements.values()];
  const savedColors = all.filter(
    ({ type, parentId }) => type === "color" && parentId === "library",
  );
  const drawn = all.filter(({ type }) => type !== "page" && type !== "color");
  const holders = all.filter(({ type }) => type === "page" || type === "frame" || type === "group");
  const element = pick(drawn);
  const order = `a${below(10)}`;
  const update = (of: DesignElement, props: DesignProps): DesignOperation => ({
    type: "update",
    id: of.id,
    expectedVersion: of.version,
    props,
  });
  const kind = below(14);
  const savedColor = pick(savedColors);
  if (kind === 12) {
    if (savedColor !== undefined && below(3) > 0) {
      const { id: gone, version: expectedVersion } = savedColor;
      return below(3) === 0
        ? [{ type: "delete", id: gone, expectedVersion, seenRevision } as const]
        : [update(savedColor, { light: `#0000${10 + below(90)}` })];
    }
    const color = id(`e${++made}`);
    const props = { light: "#000000" };
    return [
      { type: "create", id: color, parentId: id("library"), order, elementType: "color", props },
    ] satisfies ReadonlyArray<DesignOperation>;
  }
  if (kind === 13 && element !== undefined && savedColor !== undefined) {
    const fill = { order: "a0", kind: "solid", color: "#000000", colorId: savedColor.id };
    return [update(element, { fills: { base: fill } })];
  }
  if (kind < 3 || element === undefined) {
    const elementType = pick(TYPES)!;
    const props = {
      name: "new",
      x: below(900),
      width: 50,
      ...(elementType === "path" && { data: "M0,0L50,50" }),
    };
    return [
      {
        type: "create",
        id: id(`e${++made}`),
        parentId: pick(holders)!.id,
        order,
        elementType,
        props,
      },
    ] satisfies ReadonlyArray<DesignOperation>;
  }
  if (kind < 6) {
    const holder = pick(
      holders.filter((each) => !isInDesignElement(elements, each.id, element.id)),
    );
    const { id: moved, version: expectedVersion } = element;
    return [
      { type: "move", id: moved, expectedVersion, parentId: holder!.id, order } as const,
      update(element, { x: below(900) }),
    ];
  }
  if (kind < 7) return [update(element, { x: below(900), width: 10 + below(90) })];
  if (kind < 8) return [update(element, { name: `name ${below(900)}` })];
  if (kind < 9 && element.type === "text") {
    const runs = { base: { order: "a0", text: `text ${below(900)}` } };
    return [update(element, { runs, width: 10 + below(90), x: below(900) })];
  }
  if (kind < 11 && element.type === "path") {
    return [update(element, { data: `M0,0L${below(900)},50`, x: below(900) })];
  }
  const { id: gone, version: expectedVersion } = element;
  return [{ type: "delete", id: gone, expectedVersion, seenRevision } as const];
}

/** What a batch of the person may do to the file as it was `before` it. */
function check(
  { key, batchId, operations, step }: PendingBatch,
  before: DesignElements,
  after: DesignElements,
  isLastByBot: (changed: string) => boolean,
) {
  const isPut = (each: string) => operations.some(({ type, id }) => type === "move" && id === each);
  for (const [removed, element] of before) {
    if (after.has(removed)) continue;
    let seen = step.deleted.find((each) => each.id === removed);
    // The one that was asked for goes wherever it is by then. What it holds must be what was seen.
    const isAskedFor = operations.some(
      ({ type, id: each }) => type === "delete" && each === removed,
    );
    if (isAskedFor && seen !== undefined) {
      seen = { ...seen, parentId: element.parentId, order: element.order };
    }
    expect(isSameDesignElement(element, seen), `${removed} was seen in what was deleted`).toBe(
      true,
    );
  }
  for (const operation of operations) {
    if (operation.type !== "update" && operation.type !== "move") continue;
    const now = before.get(operation.id)!;
    const seen = step.changed.find(
      ({ before: { id: changed } }) => changed === operation.id,
    )?.before;
    const isPlace =
      operation.type === "move" ||
      (!("runs" in operation.props) && DESIGN_PLACE.some((name) => name in operation.props));
    if (!isPlace || seen === undefined) continue;
    if (operation.type === "update" && !isPut(now.id)) {
      expect(now.parentId, `${now.id} is still in what held it`).toBe(seen.parentId);
    }
    if (operation.type === "update" && "data" in operation.props) {
      expect(now.props.data, `${now.id} has the points that were seen`).toBe(seen.props.data);
    }
    if (batchId === key && isLastByBot(now.id)) {
      expect(isSameDesignElement(now, seen), `${now.id} is as it was seen`).toBe(true);
    }
  }
}

async function play(seed: number) {
  const random = chance(seed);
  const { below } = random;
  const server = makeServer();
  const outbox = makeDesignOutbox();
  const { history } = outbox;
  let isConnected = true;
  let news: Array<DesignEvent> = [];
  let asked: { input: DesignApplyInput; answer: (outcome: DesignSendOutcome) => void } | null =
    null;
  const saved = new Set<string>();
  /** The revisions that a bot made. */
  const byBots = new Set<number>();

  const tell = (event: DesignEvent | undefined) => {
    if (event !== undefined && isConnected) news.push(event);
  };
  const byBot = (operations: ReadonlyArray<DesignOperation>) => {
    const { event } = server.apply(`bot-${++made}`, operations);
    if (event !== undefined) byBots.add(server.revision());
    tell(event);
  };
  byBot([
    { type: "create", id: id("page"), parentId: null, order: "a0", elementType: "page", props: {} },
    ...["F", "G"].map((name): DesignOperation => ({
      type: "create",
      id: id(name),
      parentId: id("page"),
      order: "a0",
      elementType: "frame",
      props: { name },
    })),
  ]);
  let following = followDesign({ file: null, arriving: [] }, server.snapshot());
  news = [];
  const file = (): DesignFile => following.file!;
  const shown = () =>
    outbox
      .pending()
      .filter(
        ({ batchId, revision }) =>
          !file().batches.includes(batchId) && (revision === null || revision > file().revision),
      )
      .reduce<DesignElements>(
        (elements, batch) => withDesignOperations(elements, batch.operations, batch.restored),
        file().elements,
      );

  const hear = () => {
    const event = news.shift();
    if (event !== undefined) following = followDesign(following, event);
  };
  const serve = (isAnswerLost: boolean) => {
    if (asked === null) return;
    const { input, answer } = asked;
    asked = null;
    const { outcome, event } = server.apply(
      input.batchId,
      input.operations,
      (before, after, changedIn) => {
        const batch = outbox.pending().find(({ batchId }) => batchId === input.batchId)!;
        expect(saved.has(batch.key), "a change is saved once").toBe(false);
        saved.add(batch.key);
        check({ ...batch, operations: input.operations }, before, after, (changed) =>
          byBots.has(changedIn(changed)),
        );
      },
    );
    tell(event);
    answer(isAnswerLost ? { type: "lost" } : outcome);
  };
  const connect = (isNow: boolean) => {
    if (isNow === isConnected) return;
    isConnected = isNow;
    news = isNow ? [server.snapshot()] : [];
    if (isNow || asked === null) return;
    // It goes before the batch comes, or before its answer does.
    if (below(2) === 0) serve(true);
    else asked.answer({ type: "lost" });
    asked = null;
  };
  const options = () => ({
    target,
    file: file(),
    apply: (input: DesignApplyInput) =>
      isConnected
        ? new Promise<DesignSendOutcome>((answer) => (asked = { input, answer }))
        : Promise.resolve({ type: "lost" } as const),
  });
  /** As `change` and `turn` of `useDesignFile` do. */
  const change = () => {
    const elements = shown();
    const operations = gesture(elements, random, file().revision);
    const step = designStep(elements, withDesignOperations(elements, operations));
    const entry = history.add(step);
    const onRefused = () => history.drop(entry);
    outbox.send({ operations, restored: [], step, isOnTop: below(3) > 0, onRefused }, options());
  };
  const turn = (way: "undo" | "redo") => {
    const entry = history.last(way);
    if (entry === null) return;
    const elements = shown();
    const back = takeBackDesignStep(elements, entry.step, file().revision);
    const { operations, restored } = back;
    if (operations.length === 0) return history.drop(entry);
    const step = designStep(elements, withDesignOperations(elements, operations, restored));
    const onRefused = history.turn(way, entry, step);
    outbox.send({ operations, restored, step, isOnTop: false, onRefused }, options());
  };

  const settle = () => vi.advanceTimersByTimeAsync(0);
  for (let count = 0; count < 45; count++) {
    const what = below(20);
    if (what < 6) change();
    else if (what < 8) turn(below(3) === 0 ? "redo" : "undo");
    else if (what < 11) byBot(gesture(server.live(), random, server.revision()));
    else if (what < 14) hear();
    else if (what < 17) serve(below(5) === 0);
    else if (what < 19) connect(below(2) === 0);
    else await vi.advanceTimersByTimeAsync(4000);
    await settle();
  }
  connect(true);
  for (
    let count = 0;
    count < 200 && outbox.pending().some((each) => each.revision === null);
    count++
  ) {
    serve(false);
    await vi.advanceTimersByTimeAsync(4000);
  }
  while (news.length > 0) hear();
  const drawing = (elements: DesignElements) =>
    [...elements.values()].sort((one, other) => (one.id < other.id ? -1 : 1));
  expect(drawing(shown())).toEqual(drawing(server.live()));
}

const SEEDS = 400;
it.each([0, 1, 2, 3])(
  "loses nothing and shows what is saved, whatever comes in between (part %i)",
  async (part) => {
    for (let seed = part * SEEDS + 1; seed <= (part + 1) * SEEDS; seed++) {
      await play(seed).catch((error: Error) => {
        error.message = `seed ${seed}: ${error.message}`;
        throw error;
      });
    }
  },
);
