import { DesignProps, OrchestratorMcpFailure, PositiveInt } from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as DesignAssets from "../../../design/assets/DesignAssets.ts";
import * as DesignFiles from "../../../design/DesignFiles.ts";
import * as DesignGestures from "../../../design/DesignGestures.ts";
import * as DesignPictures from "../../../design/picture/DesignPictures.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import { FONT_NAMES } from "./botSettings.ts";

/** In one call. Each is saved and shown on its own, so a stopped bot stops between two. */
const MAX_CREATED = 20;
export const LISTED = 50;
const MAX_LISTED = 200;
/** What a bot says under a comment: the rest goes in its message. */
const LONGEST_ANSWER = 600;

const Id = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(64));
const Version = PositiveInt.annotate({ description: "Its v number, as you last read it." });

/** An element as a bot reads it. */
const BotDesignElement = Schema.Struct({
  id: Schema.String,
  type: Schema.String,
  version: Schema.Number,
  parent: Schema.NullOr(Schema.String),
  settings: DesignProps,
  /** Settings too long to show, with their length. */
  leftOut: Schema.optionalKey(Schema.Array(Schema.String)),
  holds: Schema.optionalKey(Schema.Struct({ count: Schema.Number, code: Schema.String })),
});

const Created = Schema.Struct({
  key: Schema.optionalKey(Schema.String),
  id: Schema.String,
  version: Schema.Number,
});

/** Why a design was not changed, and what the bot needs to go on. */
export class DesignToolFailure extends Schema.TaggedError<DesignToolFailure>()(
  "DesignToolFailure",
  {
    code: Schema.Literals([
      "capability_denied",
      /** Someone changed the element since the bot read it. */
      "changed",
      "not_found",
      "invalid_request",
      "orchestration_error",
    ]),
    message: Schema.String,
    /** The element as it is now. */
    element: Schema.optionalKey(BotDesignElement),
    /** What the call placed before it was refused, and which stays. */
    created: Schema.optionalKey(Schema.Array(Created)),
  },
) {}

const failure = Schema.Union([DesignToolFailure, OrchestratorMcpFailure]);
const dependencies = [
  McpInvocationContext.McpInvocationContext,
  ThreadManagementService.ThreadManagementService,
  DesignAssets.DesignAssets,
  DesignFiles.DesignFiles,
  DesignGestures.DesignGestures,
];
/** For `show`, which leads to a design too. */
export { dependencies as designDependencies, failure as designFailure };

const reading = <T extends Tool.Any>(tool: T): T =>
  tool
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenUnlessBotThreadWithDesign) as T;

const writing = <T extends Tool.Any>(tool: T, destructive: boolean): T =>
  tool
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, destructive)
    .annotate(Tool.Idempotent, false)
    .annotate(Tool.OpenWorld, false)
    .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenUnlessBotThreadWithDesign) as T;

const DesignListTool = reading(
  Tool.make("design_list", {
    description:
      'List the elements of this project\'s Design file, which you and the user draw in together. One line each, indented under what holds it, the first drawn under the others: id, type, "name", version, x,y, width×height, how many it holds and their #code. A frame marked row or column places what it holds, so those have no x,y; fill is a side that takes the room left in the frame, hug one as long as what is inside. a→b is a line that joins these two. saved lists the colors and text styles saved for the file: use them, by name, before any new value. Then read only the element you need.',
    parameters: Schema.Struct({
      inside: Schema.optionalKey(Id.annotate({ description: "Only what this element holds." })),
      after: Schema.optionalKey(Id.annotate({ description: "next, from the part before." })),
      limit: Schema.optionalKey(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_LISTED })).annotate({
          description: `Default ${LISTED}.`,
        }),
      ),
    }),
    success: Schema.Struct({
      total: Schema.Number,
      elements: Schema.String,
      next: Schema.optionalKey(Schema.String),
      saved: Schema.optionalKey(Schema.String),
    }),
    failure,
    failureMode: "return",
    dependencies,
  }).annotate(Tool.Title, "List a design's elements"),
);

const DesignReadTool = reading(
  Tool.make("design_read", {
    description: "Read one element of the Design file: settings and version.",
    parameters: Schema.Struct({ id: Id }),
    success: BotDesignElement,
    failure,
    failureMode: "return",
    dependencies,
  }).annotate(Tool.Title, "Read a design element"),
);

export const DesignLookTool = reading(
  Tool.make("design_look", {
    description:
      "See an element of the Design file as the user does: a picture, and what goes past an edge, does not fit or is hard to read. Check it before you finish.",
    parameters: Schema.Struct({ id: Id }),
    success: Schema.Struct({
      description: Schema.String,
      /** Pixels of the picture for one unit of the drawing. */
      scale: Schema.optionalKey(Schema.Number),
      screenshot: Schema.optionalKey(
        Schema.Struct({
          mimeType: Schema.Literal("image/png"),
          data: Schema.String,
          width: Schema.Number,
          height: Schema.Number,
        }),
      ),
    }),
    failure,
    failureMode: "return",
    dependencies: [...dependencies, DesignPictures.DesignPictures],
  }).annotate(Tool.Title, "Check a design element"),
);

const DesignCreateTool = writing(
  Tool.make("design_create", {
    description: `Draw elements in the Design file; the user sees each appear. Types: page, frame and group, which hold others, rectangle, ellipse, line, polygon, star, path, text, image, combination, mask. Settings, all optional: name, x and y from the top left corner of what holds it, width, height, rotation, opacity, fill "#1a2b3c", stroke {color, width}, radius. Text: text, fontSize, fontWeight, fontFamily (${FONT_NAMES}, or one imported in the file), align, list (bullet or number, one item a line), grow "height" or "width" to be as large as its words. Frame: layout {mode: row or column, gap, padding: {top, right, bottom, left}, align: start, center, end or stretch, justify: start, center, end or space-between, wrap: true for more rows}, which places what it holds in order, not by x and y. sizing {horizontal, vertical}: hug to be as large as what it holds, fill, for what is in it, to take the room left. Note: a text with note yellow, pink, blue, green, orange, violet or a color. Line: end "arrow", curved true; from and to, each an id or key, join two elements and follow them, without x or y. Path: data, any d of SVG. Combination: one shape of those it holds, operation unite, subtract (from the first), intersect or exclude. Mask: its front shape cuts the rest. Image: attachment, attached to this conversation, and fit cover or contain. As a background: fills {photo: {order: "a0", kind: "image", attachment, fit}}. Saved for the whole file, without a parent: color {name, light, dark} and text-style {name, fontSize, fontWeight…}; then fill "its name" and textStyle "its name" follow it, and colorMode dark on a frame takes the dark colors. A frame with role "component" is drawn once and shown again by type instance {component: its name, parts: {"name of a text or shape in it": {text, fill}}}, which follows it. In a frame with role "variants", components are states of one: component "Card/Hover". link {to: a frame of the same page, transition: none, fade or slide, duration in ms, direction: left, right, up or down} on any element opens that screen when the user tries the page; start on the page is the first screen. Asked for several directions, draw a frame for each on the same page, side by side and of the same size, each with a name and track: "its idea in a sentence"; the user keeps one, or asks to mix some, which is one more track beside them. A refusal lists every setting of the type.`,
    parameters: Schema.Struct({
      elements: Schema.Array(
        Schema.Struct({
          type: Schema.String,
          settings: Schema.optionalKey(DesignProps),
          parent: Schema.optionalKey(
            Id.annotate({
              description:
                "What holds it: an id, or a key of this call. Default: the page you drew on last.",
            }),
          ),
          before: Schema.optionalKey(
            Id.annotate({ description: "The one it goes right under. Default: on top." }),
          ),
          key: Schema.optionalKey(
            Id.annotate({ description: "A name for later elements of this call." }),
          ),
        }),
      ).check(Schema.isMinLength(1), Schema.isMaxLength(MAX_CREATED)),
    }),
    success: Schema.Struct({ created: Schema.Array(Created) }),
    failure,
    failureMode: "return",
    dependencies,
  }).annotate(Tool.Title, "Draw in a design"),
  false,
);

const DesignUpdateTool = writing(
  Tool.make("design_update", {
    description:
      "Change the settings of one element of the Design file: only those you name, and null removes one. A layout given to a frame puts what it holds in the order it is read on the drawing; layout null leaves all of it where it is. If someone changed it since you read it, nothing changes and you get it as it is now: decide again, and keep their change.",
    parameters: Schema.Struct({
      id: Id,
      version: Version,
      settings: DesignProps,
      answer: Schema.optionalKey(
        Schema.String.check(Schema.isMaxLength(LONGEST_ANSWER)).annotate({
          description:
            "Only for an element the user commented: what you did about it, or why not, in a sentence or two. Shown under the comment. With settings {}, it only answers.",
        }),
      ),
    }),
    success: Schema.Struct({
      version: Schema.Number,
      note: Schema.optionalKey(Schema.String),
    }),
    failure,
    failureMode: "return",
    dependencies,
  }).annotate(Tool.Title, "Change a design element"),
  true,
);

const DesignMoveTool = writing(
  Tool.make("design_move", {
    description:
      "Move one element of the Design file: to x and y, into another parent, or under another element. In a frame with a layout, before gives the place, not x and y.",
    parameters: Schema.Struct({
      id: Id,
      version: Version,
      x: Schema.optionalKey(Schema.Finite),
      y: Schema.optionalKey(Schema.Finite),
      parent: Schema.optionalKey(
        Id.annotate({ description: "What holds it then. It goes on top." }),
      ),
      before: Schema.optionalKey(
        Id.annotate({ description: "The one it goes right under, in the same parent." }),
      ),
    }),
    success: Schema.Struct({ version: Schema.Number }),
    failure,
    failureMode: "return",
    dependencies,
  }).annotate(Tool.Title, "Move a design element"),
  false,
);

const DesignDeleteTool = writing(
  Tool.make("design_delete", {
    description: "Delete one element of the Design file, and all it holds.",
    parameters: Schema.Struct({
      id: Id,
      version: Version,
      code: Schema.optionalKey(
        Schema.String.check(Schema.isMaxLength(20)).annotate({
          description: "For one that holds others: their code, as you last read it.",
        }),
      ),
    }),
    success: Schema.Struct({ deleted: Schema.Number }),
    failure,
    failureMode: "return",
    dependencies,
  }).annotate(Tool.Title, "Delete a design element"),
  true,
);

export const DesignToolkit = Toolkit.make(
  DesignListTool,
  DesignReadTool,
  DesignCreateTool,
  DesignUpdateTool,
  DesignMoveTool,
  DesignDeleteTool,
);

/** On its own: its answer holds a picture, which the others' way of answering would send as text. */
export const DesignLookToolkit = Toolkit.make(DesignLookTool);
