import * as Schema from "effect/Schema";

import {
  IsoDateTime,
  MessageId,
  NonNegativeInt,
  PositiveInt,
  ProjectId,
  RunId,
  ThreadId,
} from "./baseSchemas.ts";
import { BotId } from "./bots.ts";

/**
 * A design file is a flat tree of elements, changed only by batches (`DesignApplyInput`). Settings
 * a client or the server does not know are kept and shown to others. No setting is an array: what
 * repeats is a map by entry id, so changing one entry never erases what a newer version put in another.
 */

/**
 * The newest format this version reads and writes: 2 has saved colors and text styles, 3 copies of
 * components, 4 combinations and masks, 5 notes and lines that bend or hang on elements. A file takes it
 * with the first of them, so an older app goes on changing the others. Raised only when an older version
 * would misread a file: a server refuses to write a newer format.
 */
export const DESIGN_FORMAT = 5;

export const DESIGN_LIMITS = {
  operations: 500,
  /** One batch's operations, in UTF-8 bytes of JSON; so are the two below. */
  batchBytes: 4 * 1024 * 1024,
  elementBytes: 256 * 1024,
  fileBytes: 32 * 1024 * 1024,
  /** Elements of one file, deleted ones left out. */
  elements: 10_000,
  depth: 64,
  /** Of one path. */
  pathPoints: 10_000,
  /** Of what one path is written as, in letters. */
  pathLength: 200_000,
  /**
   * Of one combination: what it holds, and the points of all its shapes. Past the last, what the shapes
   * make is not worked out.
   */
  combinedShapes: 100,
  combinedPoints: 4_000,
} as const;

/** An image that goes in a design. The rest is read from its first bytes, before it is decoded. */
export const DESIGN_IMAGE_LIMITS = {
  bytes: 20 * 1024 * 1024,
  /** A 48 megapixel photo fits. */
  pixels: 50_000_000,
  /** What browsers can draw in one piece. */
  side: 16_384,
  /** All the files kept beside one design file. */
  designBytes: 500 * 1024 * 1024,
} as const;

/** A font that is imported into a design. */
export const DESIGN_FONT_LIMITS = { bytes: 10 * 1024 * 1024 } as const;

// Starts with a letter or digit, so no id is `__proto__`.
const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

/** Given by whoever creates the element, and never changed or used again. */
export const DesignElementId = Schema.String.check(Schema.isPattern(ID)).pipe(
  Schema.brand("DesignElementId"),
);
export type DesignElementId = typeof DesignElementId.Type;

/** Sorts among its siblings as plain text; see `@yunoo/shared/designOrder`. */
export const DesignOrderKey = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9]{1,512}$/));

/** A part of a copy: what its component calls it, and what each copy that it is inside is called there. */
const PART = /^(?:\.|[A-Za-z0-9][A-Za-z0-9_-]{0,63}(?:\/[A-Za-z0-9][A-Za-z0-9_-]{0,63}){0,63})$/;

const Entries = <Entry extends Schema.Top>(entry: Entry) =>
  Schema.Record(Schema.String.check(Schema.isPattern(ID)), entry);

const between = (minimum: number, maximum: number) =>
  Schema.Finite.check(Schema.isBetween({ minimum, maximum }));
const Position = between(-1_000_000, 1_000_000);
const Length = between(0, 1_000_000);
const Share = between(0, 1);
const Color = Schema.String.check(Schema.isPattern(/^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/));
const OpaqueColor = Schema.String.check(Schema.isPattern(/^#[0-9a-fA-F]{6}$/));
const Point = Schema.Struct({ x: Position, y: Position });
/** The SHA-256 of a file kept beside the design file. Every setting that names one is an `asset`. */
export const DesignAssetId = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));
const Asset = DesignAssetId;
const optional = Schema.optionalKey;

const entry = { order: DesignOrderKey, hidden: optional(Schema.Boolean) };
/**
 * `colorId` is the saved color that `color` follows: it is then drawn with that one's value, and with
 * the transparency that `color` has here. `color` alone is drawn when there is no such saved color. A
 * change of `color` that does not name `colorId` ends the link.
 */
const color = { color: Color, colorId: optional(DesignElementId) };
const stops = Entries(Schema.Struct({ at: Share, ...color }));

const Fill = Schema.Union([
  Schema.Struct({
    ...entry,
    kind: Schema.Literal("solid"),
    ...color,
    opacity: optional(Share),
  }),
  // Points are shares of the element's box, so a gradient follows its size.
  Schema.Struct({
    ...entry,
    kind: Schema.Literals(["linear", "radial"]),
    from: Point,
    to: Point,
    stops,
    opacity: optional(Share),
  }),
  Schema.Struct({
    ...entry,
    kind: Schema.Literal("image"),
    asset: Asset,
    fit: Schema.Literals(["cover", "contain", "stretch", "tile"]),
    opacity: optional(Share),
  }),
]);

const Stroke = Schema.Struct({
  ...entry,
  ...color,
  width: between(0, 10_000),
  opacity: optional(Share),
  style: optional(Schema.Literals(["solid", "dashed", "dotted"])),
  align: optional(Schema.Literals(["center", "inside", "outside"])),
  /** Round at its ends and where it turns, as a pencil draws. */
  isRound: optional(Schema.Boolean),
});

const Effect = Schema.Union([
  Schema.Struct({
    ...entry,
    kind: Schema.Literals(["shadow", "inner-shadow"]),
    x: Position,
    y: Position,
    blur: between(0, 10_000),
    spread: optional(between(-10_000, 10_000)),
    ...color,
  }),
  Schema.Struct({
    ...entry,
    kind: Schema.Literals(["blur", "background-blur"]),
    radius: between(0, 10_000),
  }),
]);

const FontWeight = between(1, 1000);
const textStyle = {
  /** The name of a font that comes with Yunoo, or of the one in `fontFile`. */
  fontFamily: optional(Schema.String.check(Schema.isMaxLength(200))),
  /**
   * The imported font that the `fontFamily` beside it names, with the weights it has. Whoever changes
   * one of the two changes the other.
   */
  fontFile: optional(Schema.Struct({ asset: Asset, lightest: FontWeight, heaviest: FontWeight })),
  fontWeight: optional(FontWeight),
  fontSize: optional(between(0.1, 10_000)),
  italic: optional(Schema.Boolean),
  /** A multiple of the font size. */
  lineHeight: optional(between(0, 100)),
  /** In shares of the font size. */
  letterSpacing: optional(between(-10, 100)),
  transform: optional(Schema.Literals(["none", "uppercase", "lowercase", "capitalize"])),
  decoration: optional(Schema.Literals(["none", "underline", "line-through"])),
};
/** What a saved text style says of the texts that follow it. */
export const DESIGN_TEXT_STYLE_SETTINGS: ReadonlyArray<string> = Object.keys(textStyle);

const name = { name: optional(Schema.String.check(Schema.isMaxLength(200))) };

/** What a tap on the element does in a trial of the page: it opens another screen. */
const Link = Schema.Struct({
  /** A frame or a copy that the page itself holds. One that is gone is reported and opens nothing. */
  to: DesignElementId,
  /** `none` when it does not say. */
  transition: optional(Schema.Literals(["none", "fade", "slide"])),
  /** In milliseconds. */
  duration: optional(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10_000 }))),
  /** Where the new screen slides to: to the left, it comes from the right. */
  direction: optional(Schema.Literals(["left", "right", "up", "down"])),
});

/** Every element that is drawn. Its place is measured from its parent's top left corner. */
const box = {
  ...name,
  x: optional(Position),
  y: optional(Position),
  width: optional(Length),
  height: optional(Length),
  /** In degrees, clockwise, around the middle of the box. */
  rotation: optional(between(-360, 360)),
  hidden: optional(Schema.Boolean),
  locked: optional(Schema.Boolean),
  /** What copies call it, for the same part in another state of a component. Else they use its id. */
  part: optional(DesignElementId),
  opacity: optional(Share),
  blend: optional(
    Schema.Literals([
      "normal",
      "multiply",
      "screen",
      "overlay",
      "darken",
      "lighten",
      "color-dodge",
      "color-burn",
      "hard-light",
      "soft-light",
      "difference",
      "exclusion",
      "hue",
      "saturation",
      "color",
      "luminosity",
    ]),
  ),
  effects: optional(Entries(Effect)),
  /** How the element takes its place in a frame that lays out what it holds. */
  sizing: optional(
    Schema.Struct({
      horizontal: optional(Schema.Literals(["fixed", "fill", "hug"])),
      vertical: optional(Schema.Literals(["fixed", "fill", "hug"])),
    }),
  ),
  link: optional(Link),
};
const paint = { fills: optional(Entries(Fill)), strokes: optional(Entries(Stroke)) };
const corners = {
  corners: optional(
    Schema.Struct({
      topLeft: optional(Length),
      topRight: optional(Length),
      bottomRight: optional(Length),
      bottomLeft: optional(Length),
    }),
  ),
};
/** In a mask, this is the shape that cuts the others. It says nothing anywhere else. */
const cuts = { cuts: optional(Schema.Boolean) };
const lineEnd = Schema.Literals(["none", "arrow"]);
const holder = {
  ...corners,
  /** Shows what goes past its edges. */
  overflow: optional(Schema.Boolean),
  /** Which value of the saved colors it and what it holds take. Else that of the frame around it, or light. */
  colorMode: optional(Schema.Literals(["light", "dark"])),
  layout: optional(
    Schema.Struct({
      mode: Schema.Literals(["free", "row", "column"]),
      wrap: optional(Schema.Boolean),
      gap: optional(Length),
      crossGap: optional(Length),
      padding: optional(
        Schema.Struct({
          top: optional(Length),
          right: optional(Length),
          bottom: optional(Length),
          left: optional(Length),
        }),
      ),
      align: optional(Schema.Literals(["start", "center", "end", "stretch"])),
      justify: optional(Schema.Literals(["start", "center", "end", "space-between"])),
    }),
  ),
};
const picture = {
  asset: optional(Asset),
  fit: optional(Schema.Literals(["cover", "contain", "stretch"])),
  /** The part that is shown, in shares of the image. */
  crop: optional(Schema.Struct({ x: Share, y: Share, width: Share, height: Share })),
  adjust: optional(
    Schema.Struct({
      brightness: optional(between(-1, 1)),
      contrast: optional(between(-1, 1)),
      saturation: optional(between(-1, 1)),
    }),
  ),
};
const { effects, ...placed } = box;

/** `subtract` takes all the others out of the shape at the back; `exclude` keeps what an odd number cover. */
export const DesignCombineOperation = Schema.Literals([
  "unite",
  "subtract",
  "intersect",
  "exclude",
]);
export type DesignCombineOperation = typeof DesignCombineOperation.Type;

/** The closed list of element types, each with every setting it may have. */
const PROPS = {
  /** `start` is the screen that a trial opens first. Else it is the first one of the page. */
  page: Schema.Struct({ ...name, start: optional(DesignElementId) }),
  frame: Schema.Struct({
    ...box,
    ...paint,
    ...holder,
    /** The format it was made from, as `phone`; only its icon follows. */
    preset: optional(Schema.String.check(Schema.isMaxLength(40))),
    /** A component is a frame that copies show. The components in a frame of variants are its states. */
    role: optional(Schema.Literals(["component", "variants"])),
    /** The frame is one of several directions to choose from: its idea, in a sentence. */
    track: optional(Schema.String.check(Schema.isMaxLength(300))),
  }),
  /**
   * A copy of a component: drawn as that frame is now, with what this one says instead. What it holds
   * is no element of the file, see `@yunoo/shared/designCopies`.
   */
  instance: Schema.Struct({
    ...placed,
    ...holder,
    /** The frame it shows. */
    component: optional(DesignElementId),
    /**
     * What it has of its own, by part, "." for the copy itself. A list is whole: the component's own
     * no longer counts there. A part that the component no longer has is kept, and shown nowhere.
     */
    overrides: optional(
      Schema.Record(
        Schema.String.check(Schema.isPattern(PART)),
        Schema.Struct({
          /** All the words of a text. */
          text: optional(Schema.String.check(Schema.isMaxLength(100_000))),
          ...paint,
          effects,
          ...picture,
        }),
      ),
    ),
  }),
  group: Schema.Struct(box),
  /**
   * One shape made of those it holds, which stay as they are and are not drawn themselves. What they
   * make is worked out by `@yunoo/shared/designCombine` and never written here.
   */
  combination: Schema.Struct({
    ...box,
    ...paint,
    ...cuts,
    operation: optional(DesignCombineOperation),
  }),
  /** What it holds, cut along one of the shapes among it (`@yunoo/shared/designMask`). */
  mask: Schema.Struct(box),
  rectangle: Schema.Struct({ ...box, ...paint, ...corners, ...cuts }),
  ellipse: Schema.Struct({ ...box, ...paint, ...cuts }),
  /** From the left to the right of its box, whose height is 0. An arrow is a line with an end. */
  line: Schema.Struct({
    ...box,
    strokes: paint.strokes,
    start: optional(lineEnd),
    end: optional(lineEnd),
    /**
     * The elements its ends hang on. It then goes from one to the other wherever they are: its own box
     * only says where an end is without one. See `@yunoo/shared/designArrows`.
     */
    from: optional(DesignElementId),
    to: optional(DesignElementId),
    curved: optional(Schema.Boolean),
  }),
  polygon: Schema.Struct({
    ...box,
    ...paint,
    ...cuts,
    sides: optional(Schema.Int.check(Schema.isBetween({ minimum: 3, maximum: 100 }))),
  }),
  star: Schema.Struct({
    ...box,
    ...paint,
    ...cuts,
    points: optional(Schema.Int.check(Schema.isBetween({ minimum: 3, maximum: 100 }))),
    innerRadius: optional(Share),
  }),
  path: Schema.Struct({
    ...box,
    ...paint,
    ...cuts,
    /**
     * Absolute moves, lines, cubic curves and closes only, in the element's own box: 0,0 is its top
     * left corner. Each move starts another part, and one inside another makes a hole. Read and
     * written by `@yunoo/shared/designPath`.
     */
    data: optional(
      Schema.String.check(
        Schema.isMaxLength(DESIGN_LIMITS.pathLength),
        Schema.isPattern(/^[MLCZ0-9 ,.-]*$/),
      ),
    ),
    fillRule: optional(Schema.Literals(["nonzero", "evenodd"])),
  }),
  text: Schema.Struct({
    ...box,
    ...paint,
    ...textStyle,
    /** The saved text style it follows: what that one says counts, and not the settings above. */
    textStyle: optional(DesignElementId),
    /** The text is every run's, in order; a run says only where it differs from the element. */
    runs: optional(
      Entries(
        Schema.Struct({
          order: DesignOrderKey,
          text: Schema.String.check(Schema.isMaxLength(100_000)),
          color: optional(color.color),
          colorId: color.colorId,
          ...textStyle,
        }),
      ),
    ),
    align: optional(Schema.Literals(["start", "center", "end", "justify"])),
    verticalAlign: optional(Schema.Literals(["top", "middle", "bottom"])),
    list: optional(Schema.Literals(["none", "bullet", "number"])),
    /** What grows with the text: its width, its height, or nothing. */
    grow: optional(Schema.Literals(["width", "height", "none"])),
    /** The color of the note it is written on, which is as tall as the text. */
    note: optional(OpaqueColor),
  }),
  /** A saved color, for `colorId` to name. Without `dark`, it is the same in dark frames. */
  color: Schema.Struct({ ...name, light: optional(OpaqueColor), dark: optional(OpaqueColor) }),
  /** A saved text style, for the `textStyle` of texts to name. */
  "text-style": Schema.Struct({ ...name, ...textStyle }),
  image: Schema.Struct({
    ...box,
    ...corners,
    strokes: paint.strokes,
    ...picture,
  }),
} as const;
export const DESIGN_ELEMENT_PROPS = PROPS;
export type DesignElementType = keyof typeof PROPS;

/** Settings as they are stored, those this version does not know included. */
export const DesignProps = Schema.Record(Schema.String, Schema.Json);
export type DesignProps = typeof DesignProps.Type;

export const DesignElement = Schema.Struct({
  id: DesignElementId,
  /**
   * Null for a page, and only for a page. What is saved for the whole file stands on a shelf, which is
   * no element: see `@yunoo/shared/designLibrary`.
   */
  parentId: Schema.NullOr(DesignElementId),
  order: DesignOrderKey,
  /** Open text, so an element of a newer version still comes through. */
  type: Schema.String,
  /** Goes up by one with each batch that touches the element. */
  version: PositiveInt,
  props: DesignProps,
});
export type DesignElement = typeof DesignElement.Type;

/** Whose file: its project's, or the thread's own when it has no project. The server decides. */
export const DesignTarget = Schema.Union([
  Schema.Struct({ type: Schema.Literal("thread"), threadId: ThreadId }),
  /** For a thread that is not started yet. */
  Schema.Struct({ type: Schema.Literal("project"), projectId: ProjectId }),
]);
export type DesignTarget = typeof DesignTarget.Type;

export const DesignActor = Schema.Union([
  Schema.Struct({ type: Schema.Literal("owner") }),
  Schema.Struct({ type: Schema.Literal("bot"), botId: BotId }),
]);
export type DesignActor = typeof DesignActor.Type;

/** The element's version before the batch: 0 for one that the same batch creates. */
const expectedVersion = NonNegativeInt;

export const DesignOperation = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("create"),
    id: DesignElementId,
    parentId: Schema.NullOr(DesignElementId),
    order: DesignOrderKey,
    elementType: Schema.String.check(Schema.isMaxLength(40)),
    props: DesignProps,
  }),
  /**
   * Only what changes: a setting left out stays, `null` removes one, and an object is changed the
   * same way, field by field.
   */
  Schema.Struct({
    type: Schema.Literal("update"),
    id: DesignElementId,
    expectedVersion,
    props: DesignProps,
  }),
  Schema.Struct({
    type: Schema.Literal("move"),
    id: DesignElementId,
    expectedVersion,
    parentId: Schema.NullOr(DesignElementId),
    order: DesignOrderKey,
  }),
  /** Deletes what the element holds too, unless some of it changed after `seenRevision`. */
  Schema.Struct({
    type: Schema.Literal("delete"),
    id: DesignElementId,
    expectedVersion,
    seenRevision: NonNegativeInt,
  }),
  /** Brings back a deleted element with exactly what went with it. */
  Schema.Struct({ type: Schema.Literal("restore"), id: DesignElementId, expectedVersion }),
]);
export type DesignOperation = typeof DesignOperation.Type;

/** Applied in order, all or none. */
export const DesignApplyInput = Schema.Struct({
  target: DesignTarget,
  /** Sent again with the same operations after a lost answer, the batch is applied once. */
  batchId: Schema.String.check(Schema.isPattern(ID)),
  operations: Schema.Array(DesignOperation).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(DESIGN_LIMITS.operations),
  ),
});
export type DesignApplyInput = typeof DesignApplyInput.Type;

export const DesignApplyResult = Schema.Struct({
  revision: PositiveInt,
  /**
   * The version of each element an operation names, deleted ones included. After a copy, that of the
   * new page alone; after a version is restored, none.
   */
  versions: Schema.Record(Schema.String, PositiveInt),
});
export type DesignApplyResult = typeof DesignApplyResult.Type;

/**
 * The newest format the client reads, 1 when it does not say. It gets a file of a newer one as a
 * drawing alone, with each color and text as it is seen, and without what it cannot show.
 */
const readsFormat = { format: optional(PositiveInt) };

export const DesignSubscribeInput = Schema.Struct({ target: DesignTarget, ...readsFormat });
export type DesignSubscribeInput = typeof DesignSubscribeInput.Type;

export const DesignEvent = Schema.Union([
  /**
   * The whole file, in one or several parts: `first` drops what the client held, `last` says it is
   * all there. It can come again at any time.
   */
  Schema.Struct({
    type: Schema.Literal("snapshot"),
    /** Above `DESIGN_FORMAT`, the file is only to be looked at. */
    format: PositiveInt,
    revision: NonNegativeInt,
    elements: Schema.Array(DesignElement),
    first: Schema.Boolean,
    last: Schema.Boolean,
    /**
     * With `last`: the last batches that are in the file, the newest at the end. A client whose
     * answer was lost sees that its own is there. An older server names none.
     */
    batches: Schema.optionalKey(Schema.Array(Schema.String)),
  }),
  Schema.Struct({
    type: Schema.Literal("changed"),
    revision: PositiveInt,
    batchId: Schema.String,
    by: DesignActor,
    at: IsoDateTime,
    /** Each element created, changed, moved or brought back, whole. */
    elements: Schema.Array(DesignElement),
    deleted: Schema.Array(DesignElementId),
  }),
]);
export type DesignEvent = typeof DesignEvent.Type;

export const DesignVersion = Schema.Struct({
  id: Schema.String,
  /** The file's revision when the version was last added to. */
  revision: PositiveInt,
  /**
   * `drawn`: one request to a bot, or one series of changes by hand. `restored`: an older version
   * taken back. `copied`: one put on a page of its own. `joined`: the pages of a thread that got
   * this project. `undone`: what bots did about comments, taken back. `earlier`: what was drawn
   * before versions were kept. Open text, for newer ones.
   */
  kind: Schema.String,
  by: DesignActor,
  /** What the bot was asked, on one line. Null when nobody wrote it. */
  title: Schema.NullOr(Schema.String),
  /** When the version it restores or copies was made. */
  sourceAt: Schema.NullOr(IsoDateTime),
  /** How many batches it is made of. */
  changes: PositiveInt,
  startedAt: IsoDateTime,
  endedAt: IsoDateTime,
});
export type DesignVersion = typeof DesignVersion.Type;

export const DesignVersionsInput = Schema.Struct({ target: DesignTarget });
export type DesignVersionsInput = typeof DesignVersionsInput.Type;

/** Newest first. The file as it is now is the first one, unless `revision` is past it. */
export const DesignVersions = Schema.Struct({
  /** Above `DESIGN_FORMAT`, versions are only to be looked at. */
  format: PositiveInt,
  revision: NonNegativeInt,
  versions: Schema.Array(DesignVersion),
});
export type DesignVersions = typeof DesignVersions.Type;

/**
 * A version as it was at `revision`. Naming both keeps what is shown and what is restored the same
 * while a bot still adds to the version.
 */
const versionAt = { target: DesignTarget, versionId: Schema.String, revision: PositiveInt };

/** Answered with the parts of one snapshot. */
export const DesignReadVersionInput = Schema.Struct({ ...versionAt, ...readsFormat });
export type DesignReadVersionInput = typeof DesignReadVersionInput.Type;

/** Makes the file what the version was, as a new version. */
export const DesignRestoreVersionInput = Schema.Struct({
  ...versionAt,
  batchId: Schema.String.check(Schema.isPattern(ID)),
  /** The last revision of the present file that the person saw: what changed since is not undone. */
  seenRevision: NonNegativeInt,
});
export type DesignRestoreVersionInput = typeof DesignRestoreVersionInput.Type;

/** Adds a page of the version to the file as a new page, with new ids. */
export const DesignCopyVersionInput = Schema.Struct({
  ...versionAt,
  batchId: Schema.String.check(Schema.isPattern(ID)),
  pageId: DesignElementId,
  /** The new page's. */
  name: Schema.String.check(Schema.isMaxLength(200)),
});
export type DesignCopyVersionInput = typeof DesignCopyVersionInput.Type;

/** An element that has comments, in the message that brought them. */
export const DesignCommentedElement = Schema.Struct({
  messageId: MessageId,
  elementId: DesignElementId,
});
export type DesignCommentedElement = typeof DesignCommentedElement.Type;

/** What the user asked about an element, and what the bot did about it. */
export const DesignCommentRow = Schema.Struct({
  ...DesignCommentedElement.fields,
  threadId: ThreadId,
  botId: BotId,
  /** The words of each comment, as they were sent. */
  comments: Schema.Array(Schema.String),
  /** Null until the bot answered. */
  answer: Schema.NullOr(Schema.String),
  /**
   * `none`: nothing was changed. `made`: changed. `undone`: changed, then taken back. `lost`: changed
   * too long ago to be taken back. Open text, for newer ones.
   */
  state: Schema.String,
  /** The file right before the changes that stand. Null when there are none, or it is forgotten. */
  before: Schema.NullOr(Schema.Struct({ versionId: Schema.String, revision: PositiveInt })),
});
export type DesignCommentRow = typeof DesignCommentRow.Type;

export const DesignCommentWorkInput = Schema.Struct({ target: DesignTarget });
export type DesignCommentWorkInput = typeof DesignCommentWorkInput.Type;

/** What bots did about the comments of a file and nobody kept yet, whole each time, oldest first. */
export const DesignCommentWork = Schema.Struct({ rows: Schema.Array(DesignCommentRow) });
export type DesignCommentWork = typeof DesignCommentWork.Type;

export const DesignWorkedPageInput = Schema.Struct({ target: DesignTarget, threadId: ThreadId });
export type DesignWorkedPageInput = typeof DesignWorkedPageInput.Type;

/** The page a thread's bot worked on last, helpers included. Null when it drew on none that is left. */
export const DesignWorkedPage = Schema.Struct({ pageId: Schema.NullOr(DesignElementId) });
export type DesignWorkedPage = typeof DesignWorkedPage.Type;

const commentedElements = Schema.Array(DesignCommentedElement).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(1000),
);

/** Makes these elements what they were before the bot's changes, all in one batch. */
export const DesignUndoCommentsInput = Schema.Struct({
  target: DesignTarget,
  batchId: Schema.String.check(Schema.isPattern(ID)),
  elements: commentedElements,
});
export type DesignUndoCommentsInput = typeof DesignUndoCommentsInput.Type;

export const DesignUndoCommentsResult = Schema.Struct({
  /** Not taken back: someone changed the element since, or what it was is forgotten. */
  left: Schema.Array(DesignCommentedElement),
});
export type DesignUndoCommentsResult = typeof DesignUndoCommentsResult.Type;

/** Ends the review of these elements: their changes stay. */
export const DesignKeepCommentsInput = Schema.Struct({
  target: DesignTarget,
  elements: commentedElements,
});
export type DesignKeepCommentsInput = typeof DesignKeepCommentsInput.Type;

/** `grab` holds an element without moving it: to change its look, or to delete it. */
export const DesignGestureKind = Schema.Literals([
  "point",
  "draw",
  "write",
  "move",
  "grab",
  "show",
]);
export type DesignGestureKind = typeof DesignGestureKind.Type;

/** Where a bot's work in a design is watched from, and when it comes in front. */
export const DesignBotView = Schema.Struct({
  /** The chat it shows beside: the bot's own thread for what one of its assistants draws. */
  threadId: ThreadId,
  /** The turn of that chat the work is part of. */
  runId: RunId,
  /** Null for what is on no page, as a saved color. */
  pageId: Schema.NullOr(DesignElementId),
  /**
   * The last time the view had to come in front: the first change to a page in this turn, or a
   * `show`. Another number is another time. Null while the bot only read.
   */
  opened: Schema.NullOr(
    Schema.Struct({
      count: PositiveInt,
      isShown: Schema.Boolean,
      elementId: DesignElementId,
    }),
  ),
});
export type DesignBotView = typeof DesignBotView.Type;

/** A bot at work in a design file, one for each of its threads. */
export const DesignBotAtWork = Schema.Struct({
  botId: BotId,
  threadId: ThreadId,
  /** What it touched last. It may be deleted since, or in another file than the one shown. */
  elementId: DesignElementId,
  /** Open text, so a gesture of a newer version still comes through. */
  gesture: Schema.String,
  /** Goes up with each gesture, which tells two of the same kind apart. */
  count: PositiveInt,
  /** Absent for a thread that has had no turn. */
  view: Schema.optionalKey(DesignBotView),
});
export type DesignBotAtWork = typeof DesignBotAtWork.Type;

/**
 * Every bot at work in any design file of the server, whole each time. A bot that leaves the list
 * has finished, was stopped, failed, or waits for a person.
 */
export const DesignBotsEvent = Schema.Struct({ bots: Schema.Array(DesignBotAtWork) });
export type DesignBotsEvent = typeof DesignBotsEvent.Type;

export const DesignPagesInput = Schema.Struct({ target: DesignTarget });
export type DesignPagesInput = typeof DesignPagesInput.Type;

/** The pages of a file, whole at each change of one: what a card needs, without the drawing. */
export const DesignPagesEvent = Schema.Struct({
  pages: Schema.Array(Schema.Struct({ id: DesignElementId, name: Schema.NullOr(Schema.String) })),
});
export type DesignPagesEvent = typeof DesignPagesEvent.Type;

/** What a kept file is for: what it may hold and how it is checked depend on it. */
export const DesignAssetUse = Schema.Literals(["image", "font"]);
export type DesignAssetUse = typeof DesignAssetUse.Type;

/** Why a file cannot go in a design. */
export const DesignAssetProblem = Schema.Literals([
  "too-large",
  "too-many-pixels",
  "unknown-type",
  "damaged",
  /** The design holds as much as it may. */
  "design-full",
  /** The upload has expired, or the other design does not hold it any more. */
  "gone",
]);
export type DesignAssetProblem = typeof DesignAssetProblem.Type;

/** Keeps a file beside the design, for its elements to name. It is drawn nowhere yet. */
export const DesignAddAssetInput = Schema.Struct({
  target: DesignTarget,
  use: DesignAssetUse,
  from: Schema.Union([
    /** What `attachments.createUploadUrl` gave an id to, once uploaded. It is taken from there. */
    Schema.Struct({ type: Schema.Literal("upload"), attachmentId: Schema.String }),
    /** One that another design of this server holds, for what is copied from there. */
    Schema.Struct({ type: Schema.Literal("design"), target: DesignTarget, asset: Asset }),
  ]),
});
export type DesignAddAssetInput = typeof DesignAddAssetInput.Type;

export const DesignAsset = Schema.Struct({
  asset: Asset,
  mimeType: Schema.String,
  /** An image's, as it is seen: a photo taken on its side is counted upright. */
  width: optional(PositiveInt),
  height: optional(PositiveInt),
  /** A font's, as it is just added. Its name is empty when the file says none. */
  font: optional(
    Schema.Struct({ name: Schema.String, lightest: FontWeight, heaviest: FontWeight }),
  ),
});
export type DesignAsset = typeof DesignAsset.Type;

export class DesignError extends Schema.TaggedError<DesignError>()("DesignError", {
  reason: Schema.Literals([
    /** The server's `designEnabled` setting is off. */
    "off",
    "not-found",
    "not-allowed",
    /** An element changed since. `elements` and `gone` say what is there now, unless too large. */
    "conflict",
    /** An operation that is wrong whatever the file holds, or past a limit. */
    "invalid",
    /** The batch id was used for other operations. */
    "batch-reused",
    "newer-format",
    "storage",
  ]),
  message: Schema.String,
  elements: optional(Schema.Array(DesignElement)),
  gone: optional(Schema.Array(DesignElementId)),
  /** For a file that cannot be added. */
  problem: optional(DesignAssetProblem),
}) {}
