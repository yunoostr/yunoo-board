/** The picture of an element, as the Design tab draws it, for a bot that looks at its work. */
import type { DesignElement, DesignTarget, ThreadId } from "@yunoo/contracts";
import {
  DESIGN_LOOK_FILE,
  DESIGN_LOOK_SIDE,
  DesignLookAnswer,
  type DesignLookBox,
  designLookPage,
} from "@yunoo/shared/designLook";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as ServerConfig from "../../config.ts";
import * as HtmlRender from "../../htmlRender/HtmlRender.ts";
import * as ThreadViewers from "../../orchestration-v2/ThreadViewers.ts";
import * as PreviewBrowser from "../../preview/PreviewBrowser.ts";
import { DesignAssets } from "../assets/DesignAssets.ts";
import type { DesignCaller } from "../DesignFiles.ts";

/** A bot waits for it: past this, it goes on with the description alone. */
const LONGEST = "10 seconds";
const MIB = 1024 * 1024;
/** What the images and the fonts of one picture may weigh together. */
const MOST_FILE_BYTES = 24 * MIB;
/** With the elements of the whole file, and the page itself. */
const MOST_PAGE_LENGTH = 44 * MIB;
/** In base64. Heavier, as with photos all over it, the picture is taken again, smaller. */
const MAX_PICTURE_LENGTH = 2 * MIB;
const SCALES = [1, 0.6, 0.35];

/** Around a drawing (`DesignEditor`), in the app's standard colors (`new-design.css`). */
const CANVAS = { light: "#ececec", dark: "#111111" };

export type DesignPicture =
  | {
      readonly data: string;
      readonly width: number;
      readonly height: number;
      /** Pixels for one unit of the drawing. */
      readonly scale: number;
      /** What the browser says of the size of each element, by id. */
      readonly boxes: ReadonlyMap<string, DesignLookBox>;
    }
  /** Why there is none, in a sentence. */
  | { readonly missing: string };

export class DesignPictures extends Context.Service<
  DesignPictures,
  {
    /** Never fails, and never takes long. It opens nothing and changes nothing. */
    readonly take: (input: {
      readonly target: DesignTarget;
      /** Who looks: nothing that they may not read is drawn. */
      readonly caller: Extract<DesignCaller, { readonly threadId: ThreadId }>;
      readonly elementId: string;
      /** The whole file, as it is saved. */
      readonly elements: ReadonlyArray<DesignElement>;
      /** The names of the images and the fonts it is drawn with. */
      readonly assets: ReadonlySet<string>;
    }) => Effect.Effect<DesignPicture>;
  }
>()("yunoo/design/picture/DesignPictures") {}

const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig.ServerConfig;
  const htmlRender = yield* HtmlRender.HtmlRender;
  const previewBrowser = yield* PreviewBrowser.PreviewBrowser;
  const kept = yield* DesignAssets;
  const threadViewers = yield* ThreadViewers.ThreadViewers;

  /** The page that draws. None for a server that runs from source, without a built web app. */
  const pageOf = Effect.gen(function* () {
    const folder = config.staticDir ?? (yield* ServerConfig.resolveStaticDir());
    return folder === undefined
      ? Option.none<string>()
      : yield* fileSystem.readFileString(path.join(folder, DESIGN_LOOK_FILE)).pipe(Effect.option);
  }).pipe(
    Effect.provideService(FileSystem.FileSystem, fileSystem),
    Effect.provideService(Path.Path, path),
  );

  const draw = Effect.fn("DesignPictures.draw")(function* ({
    target,
    caller,
    elementId,
    elements,
    assets,
  }: Parameters<DesignPictures["Service"]["take"]>[0]) {
    const tooMuch: DesignPicture = {
      missing: "It takes too much for one picture: look at a smaller element in it.",
    };
    const page = yield* pageOf;
    if (Option.isNone(page)) return { missing: "This server has no built web app to draw with." };
    // An installation goes on without the bot.
    const executable = yield* previewBrowser.executable.pipe(Effect.timeoutOption("1 second"));
    if (Option.isNone(executable)) {
      return { missing: "Yunoo is installing the browser that draws it. Look again in a minute." };
    }
    const files = yield* kept.read(target, caller, assets, MOST_FILE_BYTES);
    if (files === null) return tooMuch;
    const html = designLookPage(page.value, {
      elementId,
      elements,
      files: [...files].map(([asset, bytes]) => ({ asset, data: Base64.encode(bytes) })),
      background: CANVAS[threadViewers.previewTheme(caller.threadId)?.appearance ?? "light"],
    });
    if (html.length > MOST_PAGE_LENGTH) return tooMuch;
    const { said, picture } = yield* htmlRender.photograph({
      executable: executable.value,
      html,
      expression: "YunooDesignLook.answer",
      read: DesignLookAnswer,
      side: DESIGN_LOOK_SIDE,
      scales: SCALES,
      maxLength: MAX_PICTURE_LENGTH,
    });
    if (said.size === null || picture === null) return { missing: "Nothing of it shows." };
    return {
      data: picture.png,
      width: Math.ceil(said.size.width * picture.scale),
      height: Math.ceil(said.size.height * picture.scale),
      scale: said.scale * picture.scale,
      boxes: new Map(said.boxes.map((box) => [box.id, box])),
    };
  });

  const take: DesignPictures["Service"]["take"] = (input) =>
    draw(input).pipe(
      Effect.timeoutOption(LONGEST),
      Effect.map(
        Option.getOrElse((): DesignPicture => ({ missing: `It took more than ${LONGEST}.` })),
      ),
      Effect.catch((error) =>
        Effect.logWarning("a design element could not be drawn for a bot", { error }).pipe(
          Effect.as({ missing: error.message }),
        ),
      ),
      Effect.catchDefect((defect) =>
        Effect.logError("a design element could not be drawn for a bot", { defect }).pipe(
          Effect.as({ missing: "It could not be drawn." }),
        ),
      ),
    );

  return DesignPictures.of({ take });
});

export const layer = Layer.effect(DesignPictures, make);
