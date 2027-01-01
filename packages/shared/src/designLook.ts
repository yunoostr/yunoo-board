/**
 * What the server and the page that draws an element for a bot say to each other. The page is the web
 * editor's own drawing with all it needs in it: it has no network, and nothing else to read.
 */
import { DesignAssetId, DesignElement } from "@yunoo/contracts";
import * as Schema from "effect/Schema";

/** The page, beside the web app's other files. */
export const DESIGN_LOOK_FILE = "design-look.html";
/** What stands in that file where the drawing goes, as JSON. */
export const DESIGN_LOOK_SLOT = "__YUNOO_DESIGN_LOOK__";
/** The longest side of a picture, in pixels. Agents make a larger one smaller before they see it. */
export const DESIGN_LOOK_SIDE = 1568;

/** What the page draws. */
export const DesignLookInput = Schema.Struct({
  elementId: Schema.String,
  /** The whole file: a component or a saved color may be on any page. */
  elements: Schema.Array(DesignElement),
  /** The images and the fonts it is drawn with, in base64. */
  files: Schema.Array(Schema.Struct({ asset: DesignAssetId, data: Schema.String })),
  /** The color of the canvas around the drawing. */
  background: Schema.String,
});
export type DesignLookInput = typeof DesignLookInput.Type;

const encodeInput = Schema.encodeSync(Schema.fromJsonString(DesignLookInput));
/** The page with a drawing in it. No text of the drawing can end the element that holds it. */
export const designLookPage = (file: string, input: DesignLookInput): string =>
  file.replace(DESIGN_LOOK_SLOT, () => encodeInput(input).replaceAll("<", "\\u003c"));

/** What the browser says of an element, in the units of the drawing. */
export const DesignLookBox = Schema.Struct({
  id: Schema.String,
  /** In what holds it. */
  x: Schema.Finite,
  y: Schema.Finite,
  width: Schema.Finite,
  height: Schema.Finite,
  /** How high the lines of a text are together, which may be more than its box. */
  lines: Schema.optionalKey(Schema.Finite),
});
export type DesignLookBox = typeof DesignLookBox.Type;

/** What the page answers once the drawing is there, in its top left corner. */
export const DesignLookAnswer = Schema.Struct({
  /** Of the picture, in pixels. Null when nothing of the element shows. */
  size: Schema.NullOr(Schema.Struct({ width: Schema.Finite, height: Schema.Finite })),
  /** Pixels for one unit of the drawing. */
  scale: Schema.Finite,
  boxes: Schema.Array(DesignLookBox),
});
export type DesignLookAnswer = typeof DesignLookAnswer.Type;
