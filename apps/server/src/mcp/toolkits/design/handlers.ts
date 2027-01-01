import {
  type BotId,
  type DesignAsset,
  type DesignElement,
  DesignElementId,
  type DesignError,
  type DesignOperation,
  type DesignProps,
  type OrchestrationV2ThreadShell,
} from "@yunoo/contracts";
import { isAttachedLine, withLineEnds } from "@yunoo/shared/designArrows";
import { DESIGN_COPY, isDesignCopy } from "@yunoo/shared/designCopies";
import { designHoldProblem, mergeDesignProps } from "@yunoo/shared/designElement";
import { autoLayoutOf } from "@yunoo/shared/designLayout";
import { DESIGN_LIBRARY, isSavedDesign, resolveDesign } from "@yunoo/shared/designLibrary";
import { placeDesignElements } from "@yunoo/shared/designOrder";
import { designLinkOf, relinkedDesignProps } from "@yunoo/shared/designScreens";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Random from "effect/Random";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";

import { designLockOver, lockedForBots } from "../../../design/designBatch.ts";
import * as DesignAssets from "../../../design/assets/DesignAssets.ts";
import * as DesignFiles from "../../../design/DesignFiles.ts";
import * as DesignGestures from "../../../design/DesignGestures.ts";
import * as DesignPictures from "../../../design/picture/DesignPictures.ts";
import { restartStopRequested } from "../../../orchestration-v2/RestartContinuation.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { assertLiveCaller, loadCaller, unavailable } from "../../threadAccess.ts";
import { followedInto, holderOfEnds, isHeld, leftWhere, rehung, wrongEnd } from "./arrows.ts";
import {
  assetsIn,
  fromBotSettings,
  importedFontsIn,
  toBotSettings,
  withAttachments,
} from "./botSettings.ts";
import { componentsNamed, copyForBot, copyFromBot } from "./copies.ts";
import { describeDesign } from "./describeDesign.ts";
import { layoutChange, sizeOutside } from "./designPlaces.ts";
import { designTree, type DesignTree, listDesign, quoted } from "./designTree.ts";
import { isObject } from "./json.ts";
import { savedIn, type SavedStyles, savedStylesIn } from "./savedStyles.ts";
import { asSeen, withoutMeasured } from "./textSizes.ts";
import { DesignLookToolkit, DesignToolFailure, DesignToolkit, LISTED } from "./tools.ts";

/** The saved colors and text styles that come with a list of the drawing. */
const SAVED_LISTED = 60;
/** Longer settings are named, not shown. */
const MAX_SETTINGS_CHARACTERS = 40_000;

const refuse = (code: DesignToolFailure["code"], message: string) =>
  new DesignToolFailure({ code, message });

/** The saved colors and text styles that a bot may name. */
const stylesOf = (tree: DesignTree): SavedStyles =>
  savedStylesIn(savedIn(tree.childrenOf(DESIGN_LIBRARY)));

/** A file as a bot reads it. */
interface BotFile {
  /** What the file has. A copy of a component is one element, as it looks. */
  readonly tree: DesignTree;
  readonly saved: ReadonlyMap<string, DesignElement>;
  /** With the parts that components draw in their copies. */
  readonly seen: ReadonlyMap<string, DesignElement>;
}

const elementForBot = ({ tree, saved, seen }: BotFile, element: DesignElement) => {
  const styles = stylesOf(tree);
  const copy = element.type === DESIGN_COPY ? saved.get(element.id) : undefined;
  const settings =
    copy === undefined
      ? toBotSettings(element.props, styles)
      : copyForBot(seen, copy, componentsNamed(saved.values(), tree), styles);
  const all = Object.entries(settings).map(([setting, value]) => ({
    setting,
    value,
    length: JSON.stringify(value).length,
  }));
  // The longest go first, until the rest fits.
  let total = all.reduce((sum, { length }) => sum + length, 0);
  const leftOut = new Map<string, string>();
  for (const { setting, length } of all.toSorted((one, other) => other.length - one.length)) {
    if (total <= MAX_SETTINGS_CHARACTERS) break;
    leftOut.set(setting, `${setting}: ${length} characters`);
    total -= length;
  }
  const holds = tree.insideOf(element.id);
  return {
    id: element.id,
    type: element.type,
    version: element.version,
    parent: element.parentId,
    settings: Object.fromEntries(
      all.flatMap(({ setting, value }) => (leftOut.has(setting) ? [] : [[setting, value]])),
    ),
    ...(leftOut.size > 0 && { leftOut: [...leftOut.values()] }),
    ...(holds !== undefined && { holds }),
  };
};

const notFound = (id: string) =>
  refuse(
    "not_found",
    `There is no element ${quoted(id, 64)} in this file: it was deleted, or the id is wrong. See what is there with design_list.`,
  );

/** Refused before its version is looked at: a bot that reads it again could still not change it. */
const lockedIn = (tree: DesignTree, element: DesignElement) => {
  const lock = designLockOver([element.id], tree.get, (id) => tree.get(id)?.props.locked === true);
  return lock === undefined ? undefined : refuse("capability_denied", lockedForBots(lock));
};

const changed = (file: BotFile, element: DesignElement) =>
  new DesignToolFailure({
    code: "changed",
    message:
      "Nothing was changed: this element is no longer at the version you gave. Here it is as it is now. Keep what was done since, and decide again from there.",
    element: elementForBot(file, element),
  });

/** What the design file refused, for the bot that asked. */
const refusedByFile = (error: DesignError) => {
  switch (error.reason) {
    case "off":
    case "not-allowed":
      return refuse("capability_denied", error.message);
    case "not-found":
      return refuse("not_found", error.message);
    case "invalid":
    case "batch-reused":
      return refuse("invalid_request", error.message);
    case "conflict":
      return refuse(
        "changed",
        "Nothing was changed: something around this element changed at the same moment. Read it again with design_read, or its surroundings with design_list, then decide again.",
      );
    case "newer-format":
      return refuse("orchestration_error", error.message);
    case "storage":
      return refuse(
        "orchestration_error",
        `${error.message} Nothing was changed. Try once more, then tell the user.`,
      );
  }
};

type BotShell = OrchestrationV2ThreadShell & { readonly botId: BotId };

const isBotShell = (shell: OrchestrationV2ThreadShell | undefined): shell is BotShell =>
  shell?.botId !== undefined;

/** The turn a Stop is written on: the one that runs, or the last one. */
const runOf = (shell: OrchestrationV2ThreadShell) => shell.activeRunId ?? shell.latestRunId;

/**
 * The page an element is on once `operations` are made, and what that page is then called. Null for
 * what is on none, as a saved color, and for a page that is deleted.
 */
const pageAfter = (
  tree: DesignTree,
  id: DesignElementId,
  operations: ReadonlyArray<DesignOperation>,
): DesignGestures.DesignGesture["page"] => {
  const placed = operations.find(
    (operation) =>
      (operation.type === "create" || operation.type === "move") && operation.id === id,
  );
  const names = operations.flatMap((operation) =>
    (operation.type === "create" || operation.type === "update") && operation.id === id
      ? [operation.props.name]
      : [],
  );
  const nameOf = (saved: DesignProps[string] | undefined) => {
    const name = names.find((each) => each !== undefined) ?? saved;
    return typeof name === "string" ? name.trim() : "";
  };
  if (placed?.type === "create" && placed.elementType === "page") {
    return { id, name: nameOf(undefined) };
  }
  let at =
    placed?.type === "create" || placed?.type === "move"
      ? placed.parentId === null
        ? undefined
        : tree.get(placed.parentId)
      : tree.get(id);
  while (at !== undefined && at.parentId !== null) at = tree.get(at.parentId);
  if (at?.type !== "page") return null;
  if (operations.some((operation) => operation.type === "delete" && operation.id === at.id)) {
    return null;
  }
  const { name } = at.props;
  return {
    id: DesignElementId.make(at.id),
    name: at.id === id ? nameOf(name) : typeof name === "string" ? name.trim() : "",
  };
};

/** The calling bot, with the one file it may reach: that of its own thread, or of its project. */
const botAtWork = Effect.fn("design.botAtWork")(function* () {
  const { caller: shell, scope, threads } = yield* loadCaller();
  if (!isBotShell(shell) || !scope.capabilities.has("bot-memory")) {
    return yield* refuse("capability_denied", "Only a bot's task can draw in a design.");
  }
  const files = yield* DesignFiles.DesignFiles;
  const kept = yield* DesignAssets.DesignAssets;
  const gestures = yield* DesignGestures.DesignGestures;
  const target = { type: "thread", threadId: shell.id } as const;
  const caller = { type: "bot", botId: shell.botId, threadId: shell.id } as const;

  const stopped = refuse(
    "capability_denied",
    "Nothing was changed: this work was stopped. What is already drawn stays. Do not go on.",
  );
  const services = yield* Effect.context<Effect.Services<ReturnType<typeof loadCaller>>>();
  /** Read when nothing else can write any more, so no change comes after a Stop. */
  const stillWorking = Effect.gen(function* () {
    const now = yield* loadCaller();
    yield* assertLiveCaller(now);
    if (now.caller === undefined) return yield* stopped;
    // The call may come from a background subagent, which goes on once the bot's turn is over. A
    // Stop is then written on that turn, or on one that started since.
    const runIds = new Set([runOf(shell), runOf(now.caller)].filter((id) => id !== null));
    if (runIds.size === 0) return;
    const { runs } = yield* threads
      .getThreadRecords(shell.id, ["runs"], { runIds: [...runIds] })
      .pipe(Effect.mapError(unavailable));
    for (const runId of runIds) {
      const run = runs.find(({ id }) => id === runId);
      if (run === undefined) return yield* stopped;
      const isStopped = yield* restartStopRequested(threads.getThreadRecords, now.caller, run).pipe(
        Effect.mapError(unavailable),
      );
      if (isStopped) return yield* stopped;
    }
  }).pipe(Effect.provide(services));

  /** As this call last read it: enough to tell the page of what it changes. */
  let latest = designTree([]);
  const read = files.read(target, caller).pipe(
    Effect.map(({ elements: all, revision }) => {
      const saved = new Map<string, DesignElement>(all.map((element) => [element.id, element]));
      const seen = resolveDesign(saved);
      const elements = all.map((element) => {
        const shown = seen.get(element.id)!;
        return element.type === DESIGN_COPY
          ? { ...element, props: shown.props }
          : asSeen(element, shown);
      });
      latest = designTree(elements);
      return { elements, revision, tree: latest, saved, seen };
    }),
    Effect.mapError(refusedByFile),
  );

  const refusalOf = Effect.fn("design.refusalOf")(function* (
    id: DesignElementId,
    error: DesignError,
  ) {
    if (error.reason !== "conflict") return yield* refusedByFile(error);
    if (error.gone?.includes(id) === true) return yield* notFound(id);
    if (error.elements?.some((element) => element.id === id) !== true) {
      return yield* refusedByFile(error);
    }
    // Read again rather than taken from the refusal, to say what it holds too.
    const file = yield* read;
    const element = file.tree.get(id);
    if (element === undefined) return yield* notFound(id);
    return yield* lockedIn(file.tree, element) ?? changed(file, element);
  });

  /** By its id and by what the bot calls it: read once in a call, however many elements show it. */
  const attached = new Map<string, DesignAsset>();
  const attachedAs = Effect.fn("design.attachedAs")(function* (attachment: string) {
    const known = attached.get(attachment);
    if (known !== undefined) return known;
    const asset = yield* kept.addAttached(target, caller, "image", attachment, attached);
    attached.set(attachment, asset);
    return asset;
  });
  return {
    target,
    caller,
    read,
    /** The element at the version the bot knows, or what it is now. */
    readAt: Effect.fn("design.readAt")(function* (input: {
      readonly id: string;
      readonly version: number;
    }) {
      const file = yield* read;
      const element = file.tree.get(input.id);
      if (element === undefined) return yield* notFound(input.id);
      const locked = lockedIn(file.tree, element);
      if (locked !== undefined) return yield* locked;
      if (element.version !== input.version) return yield* changed(file, element);
      return { ...file, element };
    }),
    apply: Effect.fn("design.apply")(function* (
      id: DesignElementId,
      operations: ReadonlyArray<DesignOperation>,
      gesture: DesignGestures.DesignGesture["gesture"],
      answer?: string,
    ) {
      const result = yield* files
        .apply(
          { target, batchId: yield* newId(24), operations },
          caller,
          stillWorking,
          answer === undefined ? undefined : { elementId: id, text: answer },
        )
        .pipe(Effect.catchTags({ DesignError: (error) => refusalOf(id, error) }));
      yield* made(id, gesture, operations);
      return result.versions[id] ?? 0;
    }),
    pointAt: (id: DesignElementId) => made(id, "point"),
    /** The page it drew on last, in whichever turn. */
    lastPage: files.workedPage({ target, threadId: shell.id }).pipe(
      Stream.runHead,
      Effect.map((worked) => Option.getOrUndefined(worked)?.pageId ?? undefined),
      Effect.mapError(refusedByFile),
    ),
    show: Effect.fn("design.show")(function* (id: DesignElementId) {
      if (pageAfter(latest, id, []) === null) {
        return yield* refuse("invalid_request", `${quoted(id)} is on no page: nothing was opened.`);
      }
      yield* stillWorking;
      yield* made(id, "show");
    }),
    /** Puts the attached files that settings name beside the design, and says which they are. */
    attach: Effect.fn("design.attach")(function* (settings: DesignProps) {
      const added: Array<DesignAsset> = [];
      const props = yield* withAttachments(settings, (attachment) =>
        attachedAs(attachment).pipe(
          Effect.map((asset) => {
            added.push(asset);
            return asset.asset;
          }),
          Effect.mapError(refusedByFile),
        ),
      );
      return { props, added };
    }),
  };

  function made(
    elementId: DesignElementId,
    gesture: DesignGestures.DesignGesture["gesture"],
    operations: ReadonlyArray<DesignOperation> = [],
  ) {
    return gestures.made({
      botId: caller.botId,
      threadId: caller.threadId,
      elementId,
      gesture,
      page: pageAfter(latest, elementId, operations),
    });
  }
});

const LETTERS = "abcdefghijklmnopqrstuvwxyz";
/** Short, as a bot reads and writes it again and again. A letter comes first. */
const newId = Effect.fn("design.newId")(function* (length: number) {
  let id = "";
  while (id.length < length) {
    const characters = id === "" ? LETTERS : `${LETTERS}0123456789`;
    id += characters.charAt(yield* Random.nextIntBetween(0, characters.length - 1));
  }
  return DesignElementId.make(id);
});

const savedElsewhere = (type: string) =>
  `A ${type} is saved for the whole file: it has no parent but "${DESIGN_LIBRARY}".`;

/** The page an element is on, or is. */
const pageAround = (get: (id: string) => DesignElement | undefined, id: string) => {
  let at = get(id);
  while (at !== undefined && at.type !== "page") at = get(at.parentId ?? "");
  return at?.id;
};

/**
 * Where an element goes: on top of what `parent` holds, or right under `before`. With `before`
 * alone, its parent is the one. `moves` makes room when the siblings there share one order key.
 */
const placeFor = (
  tree: DesignTree,
  type: string,
  input: {
    readonly parent?: string | undefined;
    readonly before?: string | undefined;
    /** Where it goes when nothing else says so. The first page, if that one is gone. */
    readonly page?: string | undefined;
  },
  self?: string,
): Result.Result<
  {
    readonly parentId: DesignElementId | null;
    readonly order: string;
    readonly moves: ReadonlyArray<DesignOperation>;
  },
  DesignToolFailure
> => {
  const before = input.before === undefined ? undefined : tree.get(input.before);
  if (input.before !== undefined && before === undefined)
    return Result.fail(notFound(input.before));
  let parentId: DesignElementId | null = null;
  if (isSavedDesign(type)) {
    if (input.parent !== undefined && input.parent !== DESIGN_LIBRARY) {
      return Result.fail(refuse("invalid_request", savedElsewhere(type)));
    }
    parentId = DESIGN_LIBRARY;
  } else if (input.parent !== undefined) {
    const parent = tree.get(input.parent);
    if (parent === undefined) return Result.fail(notFound(input.parent));
    if (type === "page") {
      return Result.fail(refuse("invalid_request", "A page is not inside another element."));
    }
    const problem = designHoldProblem(parent.type, type);
    if (problem !== null) {
      return Result.fail(
        refuse("invalid_request", `${problem} Use a page, a frame or a group as parent.`),
      );
    }
    parentId = parent.id;
  } else if (before !== undefined) parentId = before.parentId;
  else if (type !== "page") {
    parentId = (tree.get(input.page ?? "") ?? tree.childrenOf(null)[0])?.id ?? null;
  }
  if (before !== undefined && before.parentId !== parentId) {
    return Result.fail(
      refuse("invalid_request", `"${before.id}" is not in "${parentId}": before names a sibling.`),
    );
  }
  if (before !== undefined && before.id === self) {
    return Result.fail(refuse("invalid_request", "An element cannot go under itself."));
  }
  const siblings = tree.childrenOf(parentId).filter(({ id }) => id !== self);
  const index = before === undefined ? siblings.length : siblings.indexOf(before);
  const { orders, moved } = placeDesignElements(siblings, index);
  return Result.succeed({
    parentId,
    order: orders[0]!,
    moves: moved.map(({ id, order }) => ({
      type: "move",
      id: DesignElementId.make(id),
      expectedVersion: tree.get(id)!.version,
      parentId,
      order,
    })),
  });
};

/** Said with a layout that is given or ended, when it rests on estimates. */
const noteOf = (texts: string, isGiven: boolean) =>
  isGiven
    ? `This server cannot measure text: the size of ${texts} was estimated to read the order of what it holds. See with design_list that the order is right.`
    : `What it holds stays where it was, as far as this server can tell: it cannot measure text, and the size of ${texts} was estimated. Tell the user that places may be a little off.`;

const HELD =
  "Both ends of this line hang on elements, so it goes where they are. Move these, or set from or to to another one, or to null.";

/** What a bot sets on a line with where it then goes, or why it cannot. */
function lineChange(
  seen: ReadonlyMap<string, DesignElement>,
  line: DesignElement,
  patch: DesignProps,
): DesignProps | string {
  const get = (id: string) => seen.get(id);
  const next = { ...line, props: mergeDesignProps(line.props, patch) };
  const why = wrongEnd(get, next);
  if (why !== undefined && (patch.from !== undefined || patch.to !== undefined)) return why;
  const isPlaced = ["x", "y", "width", "rotation"].some((setting) => patch[setting] !== undefined);
  return isPlaced && isHeld(get, next) ? HELD : rehung(seen, line, patch);
}

/** The settings of a line with the ids of the elements that its ends name by key. */
const withEndsOf = (settings: DesignProps, ids: ReadonlyMap<string, string>): DesignProps =>
  withLineEnds({ type: "line", props: settings }, (end) => ids.get(end) ?? end);

const withoutNulls = (props: DesignProps): DesignProps =>
  Object.fromEntries(Object.entries(props).filter(([, value]) => value !== null));

/**
 * A change, with what it makes of the lines around it. Where the bot may not touch these, the change
 * is made alone: they still go where their ends are.
 */
const applyWithLines = <E extends { readonly _tag: string }, R>(
  apply: (
    id: DesignElementId,
    operations: ReadonlyArray<DesignOperation>,
    gesture: DesignGestures.DesignGesture["gesture"],
  ) => Effect.Effect<number, E | DesignToolFailure, R>,
  id: DesignElementId,
  operations: ReadonlyArray<DesignOperation>,
  lines: ReadonlyArray<DesignOperation>,
  gesture: DesignGestures.DesignGesture["gesture"],
) =>
  apply(id, [...operations, ...lines], gesture).pipe(
    Effect.catchIf(
      (error) =>
        lines.length > 0 &&
        error._tag === "DesignToolFailure" &&
        "code" in error &&
        error.code === "capability_denied",
      () => apply(id, operations, gesture),
    ),
  );

/** Has the user look at a page of the design, or at an element of it. */
export const showInDesign = Effect.fn("design.show")(function* (id: string) {
  const bot = yield* botAtWork();
  const { tree } = yield* bot.read;
  const element = tree.get(id);
  if (element === undefined) return yield* notFound(id);
  yield* bot.show(element.id);
});

const handlers = {
  design_list: McpToolAccess.readsAsCaller((input) =>
    Effect.gen(function* () {
      const { tree } = yield* (yield* botAtWork()).read;
      const isInLibrary = input.inside === DESIGN_LIBRARY;
      if (input.inside !== undefined && !isInLibrary && tree.get(input.inside) === undefined) {
        return yield* notFound(input.inside);
      }
      const listing = listDesign(tree, { ...input, limit: input.limit ?? LISTED });
      if (listing === null) {
        return yield* refuse(
          "not_found",
          "The element in after is no longer in this list. List again without after.",
        );
      }
      if (input.inside !== undefined || input.after !== undefined) return listing;
      const saved = listDesign(tree, { inside: DESIGN_LIBRARY, limit: SAVED_LISTED });
      if (saved === null || saved.total === 0) return listing;
      const more = saved.total - SAVED_LISTED;
      return {
        ...listing,
        saved: `${saved.elements}${more > 0 ? `\nand ${more} more: list inside "${DESIGN_LIBRARY}"` : ""}`,
      };
    }),
  ),
  design_read: McpToolAccess.readsAsCaller(({ id }) =>
    Effect.gen(function* () {
      const bot = yield* botAtWork();
      const file = yield* bot.read;
      const element = file.tree.get(id);
      if (element === undefined) return yield* notFound(id);
      yield* bot.pointAt(element.id);
      return elementForBot(file, element);
    }),
  ),
  design_create: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const bot = yield* botAtWork();
      const first = yield* bot.read;
      const { elements: there, tree, saved: before } = first;
      /** With those of this call, for a copy of a component that comes before it. */
      const soFar = new Map(before);
      const get = (id: string) => soFar.get(id);
      const total = input.elements.length;
      const nameOf = (at: number) => {
        const { key } = input.elements[at]!;
        return `Element ${at + 1} of ${total}${key === undefined ? "" : ` (${quoted(key)})`}`;
      };

      // What is wrong whatever happens meanwhile is refused before anything is drawn.
      const assets = new Set(assetsIn(there));
      const fonts = importedFontsIn(there);
      const ids = yield* Effect.forEach(input.elements, () => newId(8));
      /** With those of this call, for what comes after them in it. */
      const saved = [...savedIn(tree.childrenOf(DESIGN_LIBRARY))];
      const typeOf = new Map<string, string>();
      const idOfKey = new Map<string, DesignElementId>();
      /** A link may name a screen that comes after it. */
      const linkable = new Map(
        input.elements.flatMap(({ key }, at) => (key === undefined ? [] : [[key, ids[at]!]])),
      );
      const stored: Array<DesignProps> = [];
      const isUnplaced = input.elements.some(
        ({ type, parent, before }) =>
          parent === undefined && before === undefined && type !== "page" && !isSavedDesign(type),
      );
      /** Where the next one goes when nothing says so: this call may have moved to another page. */
      let page = (isUnplaced ? yield* bot.lastPage : undefined) ?? tree.childrenOf(null)[0]?.id;
      const pages: Array<string | undefined> = [];
      for (const [at, { type, key, parent, before, settings }] of input.elements.entries()) {
        const wrong = (message: string) =>
          refuse("invalid_request", `Nothing was drawn. ${nameOf(at)}: ${message}`);
        const { props: attached, added } = yield* bot
          .attach(type === "line" ? withEndsOf(settings ?? {}, idOfKey) : (settings ?? {}))
          .pipe(Effect.mapError(({ message }) => wrong(message)));
        const start =
          type === "page" && typeof attached.start === "string" ? attached.start : undefined;
        for (const [setting, screen] of [
          ["link.to", designLinkOf(attached)?.to] as const,
          ["start", start] as const,
        ]) {
          if (screen === undefined || linkable.has(screen) || tree.get(screen) !== undefined) {
            continue;
          }
          return yield* wrong(
            `${setting} ${quoted(screen, 64)} is neither an element of this file nor a key of this call.`,
          );
        }
        const idOfScreen = (to: string) => linkable.get(to) ?? to;
        const named: DesignProps = {
          ...relinkedDesignProps(attached, idOfScreen),
          ...(start !== undefined && { start: idOfScreen(start) }),
        };
        for (const { asset } of added) assets.add(asset);
        const { width, height } = added[0] ?? {};
        const isSized = named.width !== undefined || named.height !== undefined;
        const id = ids[at]!;
        const under = parent === undefined ? page : (idOfKey.get(parent) ?? tree.get(parent)?.id);
        const element = { id, parentId: under ?? null, order: "a0", type, version: 1, props: {} };
        const { component } = named;
        // Each copy draws the file: others have their turn in between.
        if (type === DESIGN_COPY) yield* Effect.yieldNow;
        const props =
          type === DESIGN_COPY
            ? copyFromBot(
                soFar,
                element,
                typeof component === "string"
                  ? { ...named, component: idOfKey.get(component) ?? component }
                  : named,
                {
                  assets,
                  fonts,
                  styles: savedStylesIn(saved),
                  components: componentsNamed(soFar.values(), designTree([...soFar.values()])),
                },
              )
            : fromBotSettings(
                type,
                {},
                type === "image" && !isSized && width !== undefined && height !== undefined
                  ? { ...named, width, height }
                  : named,
                assets,
                fonts,
                savedStylesIn(saved),
              );
        if (Result.isFailure(props)) return yield* wrong(props.failure);
        const drawn = { ...element, props: props.success };
        if (isAttachedLine(drawn)) {
          const holder = parent === undefined ? holderOfEnds(get, drawn) : undefined;
          const line = { ...drawn, parentId: holder ?? drawn.parentId };
          const why = wrongEnd(get, line);
          if (why !== undefined) return yield* wrong(why);
          soFar.set(id, line);
        } else soFar.set(id, drawn);
        pages.push(page);
        if (!isSavedDesign(type)) {
          const beside =
            before === undefined || type === "page" ? undefined : (idOfKey.get(before) ?? before);
          page =
            pageAround(get, parent === undefined && beside !== undefined ? beside : id) ?? page;
        }
        if (key !== undefined) idOfKey.set(key, id);
        const isSaved = isSavedDesign(type);
        if (isSaved && parent !== undefined && parent !== DESIGN_LIBRARY) {
          return yield* wrong(savedElsewhere(type));
        }
        if (isSaved) saved.push({ id: ids[at]!, type, props: props.success });
        stored.push(withoutMeasured(type, {}, props.success));
        for (const [argument, other] of [
          ["parent", isSaved ? undefined : parent] as const,
          ["before", before] as const,
        ]) {
          if (other === undefined || typeOf.has(other) || tree.get(other) !== undefined) continue;
          return yield* wrong(
            `${argument} ${quoted(other, 64)} is neither an element of this file nor the key of an earlier one in this call.`,
          );
        }
        const holder =
          parent === undefined || isSaved
            ? undefined
            : (typeOf.get(parent) ?? tree.get(parent)?.type);
        const problem = holder === undefined ? null : designHoldProblem(holder, type);
        if (problem !== null) {
          return yield* wrong(
            `${problem.charAt(0).toLowerCase()}${problem.slice(1)} Its parent is a page, a frame or a group.`,
          );
        }
        if (key !== undefined) {
          if (typeOf.has(key) || tree.get(key) !== undefined) {
            return yield* wrong(`the key ${quoted(key, 64)} is already taken.`);
          }
          typeOf.set(key, type);
        }
      }

      const idOf = new Map<string, DesignElementId>();
      const created: Array<{ key?: string; id: string; version: number }> = [];
      for (const [at, { type, key, parent, before }] of input.elements.entries()) {
        const draw = Effect.gen(function* () {
          // Read again each time: someone else draws too.
          const file = at === 0 ? first : yield* bot.read;
          const now = file.tree;
          const id = ids[at]!;
          const line = isAttachedLine({ type, props: stored[at]! }) ? soFar.get(id)! : undefined;
          const holder =
            line === undefined || before !== undefined ? undefined : holderOfEnds(now.get, line);
          const place = yield* Effect.fromResult(
            placeFor(now, type, {
              parent: parent === undefined ? holder : (idOf.get(parent) ?? parent),
              before: before === undefined ? undefined : (idOf.get(before) ?? before),
              page: pages[at],
            }),
          );
          const props =
            line === undefined
              ? stored[at]!
              : withoutNulls(
                  rehung(file.seen, { ...line, parentId: place.parentId, props: {} }, stored[at]!),
                );
          const version = yield* bot.apply(
            id,
            [
              {
                type: "create",
                id,
                parentId: place.parentId,
                order: place.order,
                elementType: type,
                props,
              },
              ...place.moves,
            ],
            type === "text" ? "write" : "draw",
          );
          if (key !== undefined) idOf.set(key, id);
          created.push({ ...(key !== undefined && { key }), id, version });
        });
        yield* draw.pipe(
          Effect.mapError((error) =>
            created.length === 0
              ? error
              : new DesignToolFailure({
                  code: error._tag === "DesignToolFailure" ? error.code : "capability_denied",
                  message: `The first ${created.length} of ${total} are drawn and stay, with the ids in created. ${nameOf(at)} was refused, and nothing after it was drawn: ${error.message}`,
                  created: [...created],
                }),
          ),
        );
      }
      return { created };
    }),
  ),
  design_update: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const bot = yield* botAtWork();
      const answer = input.answer?.trim() || undefined;
      if (answer !== undefined && Object.keys(input.settings).length === 0) {
        // The element may be deleted by now, or changed: only its comments count.
        yield* bot.apply(DesignElementId.make(input.id), [], "point", answer);
        return { version: input.version };
      }
      const { element, elements, tree, saved, seen } = yield* bot.readAt(input);
      const attached = yield* bot.attach(input.settings);
      const copy = element.type === DESIGN_COPY ? saved.get(element.id) : undefined;
      const known = {
        assets: new Set([...assetsIn(elements), ...attached.added.map(({ asset }) => asset)]),
        fonts: importedFontsIn(elements),
        styles: stylesOf(tree),
      };
      const props =
        copy === undefined
          ? fromBotSettings(
              element.type,
              element.props,
              attached.props,
              known.assets,
              known.fonts,
              known.styles,
            )
          : copyFromBot(saved, copy, attached.props, {
              ...known,
              components: componentsNamed(saved.values(), tree),
            });
      if (Result.isFailure(props)) {
        return yield* refuse("invalid_request", `Nothing was changed. ${props.failure}`);
      }
      const settings = Object.keys(props.success);
      if (settings.length === 0) {
        return yield* refuse("invalid_request", "Name at least one setting to change.");
      }
      const line = element.type === "line" ? lineChange(seen, element, props.success) : undefined;
      if (typeof line === "string") {
        return yield* refuse("invalid_request", `Nothing was changed. ${line}`);
      }
      // What a copy holds is its component's: there is nothing in it to put in order.
      const layout =
        copy === undefined ? layoutChange(tree, elements, element, props.success) : undefined;
      if (layout !== undefined && layout.moved.length > 0) {
        return yield* refuse(
          "capability_denied",
          `Nothing was changed. The user locked ${layout.moved.map((id) => quoted(id, 64)).join(", ")} in this frame, and this layout would move it. Ask the user to unlock it first.`,
        );
      }
      const version = yield* bot.apply(
        element.id,
        [
          {
            type: "update",
            id: element.id,
            expectedVersion: input.version,
            props: {
              ...layout?.props,
              ...(line ?? withoutMeasured(element.type, element.props, props.success)),
            },
          },
          ...(layout?.operations ?? []),
        ],
        isObject(props.success.runs) || isObject(input.settings.parts)
          ? "write"
          : settings.every((setting) => setting === "x" || setting === "y")
            ? "move"
            : "grab",
        answer,
      );
      return {
        version,
        ...(layout !== undefined &&
          layout.guessed > 0 && {
            note: noteOf(
              layout.guessed === 1 ? "1 text" : `${layout.guessed} texts`,
              layout.isGiven,
            ),
          }),
      };
    }),
  ),
  design_move: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const bot = yield* botAtWork();
      const { element, elements, tree, saved, seen } = yield* bot.readAt(input);
      const { x, y, parent, before } = input;
      if ((x !== undefined || y !== undefined) && isHeld(tree.get, element)) {
        return yield* refuse("invalid_request", `Nothing was changed. ${HELD}`);
      }
      const operations: Array<DesignOperation> = [];
      let holder = element.parentId;
      if (parent !== undefined || before !== undefined) {
        const place = yield* Effect.fromResult(
          placeFor(tree, element.type, { parent, before }, element.id),
        );
        holder = place.parentId;
        operations.push(
          {
            type: "move",
            id: element.id,
            expectedVersion: input.version,
            parentId: place.parentId,
            order: place.order,
          },
          ...place.moves,
        );
      }
      const isLaidOut = autoLayoutOf(tree.get(holder ?? "")) !== null;
      const settings = {
        ...(!isLaidOut && holder !== element.parentId && sizeOutside(tree, element)),
        ...(x !== undefined && { x }),
        ...(y !== undefined && { y }),
      };
      if (Object.keys(settings).length > 0) {
        const props = fromBotSettings(
          element.type,
          // A copy has settings of its component in it, which are not those of its type.
          element.type === DESIGN_COPY ? saved.get(element.id)!.props : element.props,
          settings,
          assetsIn(elements),
          importedFontsIn(elements),
          stylesOf(tree),
        );
        if (Result.isFailure(props)) {
          return yield* refuse("invalid_request", `Nothing was changed. ${props.failure}`);
        }
        operations.push({
          type: "update",
          id: element.id,
          expectedVersion: input.version,
          props: props.success,
        });
      }
      if ((x !== undefined || y !== undefined) && isLaidOut) {
        return yield* refuse(
          "invalid_request",
          "Nothing was changed: that frame places what it holds, whatever their x and y. Say which one it goes before, or change the frame's layout.",
        );
      }
      if (operations.length === 0) {
        return yield* refuse("invalid_request", "Say where to: x, y, parent or before.");
      }
      const update = operations.find((operation) => operation.type === "update");
      const moved = operations.find((operation) => operation.type === "move");
      const followed =
        moved === undefined || holder === element.parentId
          ? []
          : followedInto(
              seen,
              new Map([
                ...seen,
                [
                  element.id,
                  {
                    ...seen.get(element.id)!,
                    parentId: holder,
                    order: moved.order,
                    props: mergeDesignProps(seen.get(element.id)!.props, update?.props ?? {}),
                  },
                ],
              ]),
              element.id,
            );
      return {
        version: yield* applyWithLines(bot.apply, element.id, operations, followed, "move"),
      };
    }),
  ),
  design_delete: McpToolAccess.actsAsCaller((input) =>
    Effect.gen(function* () {
      const bot = yield* botAtWork();
      const { element, revision, ...file } = yield* bot.readAt(input);
      const { tree } = file;
      const holds = tree.insideOf(element.id);
      if (holds !== undefined && holds.code !== input.code) {
        return yield* new DesignToolFailure({
          code: input.code === undefined ? "invalid_request" : "changed",
          message: `Nothing was deleted: it holds ${holds.count} other${holds.count === 1 ? "" : "s"}, which ${input.code === undefined ? "would go with it" : "changed since you read them"}. See them with design_list, then give their code if they must all go.`,
          element: elementForBot(file, element),
        });
      }
      yield* applyWithLines(
        bot.apply,
        element.id,
        [
          {
            type: "delete",
            id: element.id,
            expectedVersion: input.version,
            seenRevision: revision,
          },
        ],
        leftWhere(file.seen, element.id),
        "grab",
      );
      return { deleted: 1 + (holds?.count ?? 0) };
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof DesignToolkit.tools>;

export const layer = McpToolAccess.toLayer(DesignToolkit, handlers);

const withAllItHolds = (tree: DesignTree, element: DesignElement): ReadonlyArray<DesignElement> => [
  element,
  ...tree.childrenOf(element.id).flatMap((child) => withAllItHolds(tree, child)),
];

export const layerLook = McpToolAccess.toLayer(DesignLookToolkit, {
  design_look: McpToolAccess.readsAsCaller(({ id }) =>
    Effect.gen(function* () {
      const { target, caller, ...bot } = yield* botAtWork();
      const { tree, saved, seen } = yield* bot.read;
      if (tree.get(id) === undefined) return yield* notFound(id);
      yield* bot.pointAt(DesignElementId.make(id));
      // With what the copies show, each as the frame it is then, and each text as it was measured.
      const whole = designTree(
        [...seen.values()].map((element) =>
          isDesignCopy(element) ? element : (tree.get(element.id) ?? element),
        ),
      );
      const element = whole.get(id)!;
      const page = whole.get(pageAround(whole.get, id) ?? id)!;
      // A text beside the element may say how much room is left for it, so its font counts too.
      const fonts = [...importedFontsIn(withAllItHolds(whole, page)).values()].flatMap(({ file }) =>
        isObject(file) ? [file.asset] : [],
      );
      const named = [...assetsIn(withAllItHolds(whole, element)), ...fonts];
      const pictures = yield* DesignPictures.DesignPictures;
      const picture = yield* pictures.take({
        target,
        caller,
        elementId: id,
        elements: [...saved.values()],
        assets: new Set(named.filter((asset) => typeof asset === "string")),
      });
      const description = describeDesign(whole, element, picture);
      if ("missing" in picture) return { description };
      const { data, width, height, scale } = picture;
      return {
        description,
        scale: Math.round(scale * 1000) / 1000,
        screenshot: { mimeType: "image/png" as const, data, width, height },
      };
    }),
  ),
});
