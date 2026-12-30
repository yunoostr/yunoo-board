// The pictures of the spaces, one file each, named by what is in it: a file never changes, so its
// name tells every device whether the picture it kept is still the right one.
// @effect-diagnostics-next-line nodeBuiltinImport:off -- A picture is named by a synchronous digest.
import * as NodeCrypto from "node:crypto";

import {
  SPACE_IMAGE_MAX_BYTES,
  SPACE_IMAGE_MAX_EDGE,
  SpaceImage,
  SpaceRejectedError,
} from "@yunoo/contracts";
import { readImageDimensions } from "@yunoo/shared/imageDimensions";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { parseBase64DataUrl } from "../imageMime.ts";
import { pictureFormat } from "./pictureFormat.ts";

export const spaceImagesFolder = (stateDir: string, path: Path.Path) =>
  path.join(stateDir, "space-images");

export interface CheckedSpaceImage {
  readonly name: SpaceImage;
  readonly bytes: Uint8Array;
}

/** Reads what a device sends. The bytes say the format, not the type the device declares. */
export const checkSpaceImage = Effect.fn("checkSpaceImage")(function* (dataUrl: string) {
  const parsed = parseBase64DataUrl(dataUrl);
  const bytes = Buffer.from(parsed?.base64 ?? "", "base64");
  if (bytes.byteLength > SPACE_IMAGE_MAX_BYTES) {
    return yield* new SpaceRejectedError({ reason: "image-too-large" });
  }
  const format = pictureFormat(bytes);
  const size = readImageDimensions(bytes);
  if (format === undefined || size === null) {
    return yield* new SpaceRejectedError({ reason: "image-unreadable" });
  }
  // A small file can hold a picture that takes all the memory of a phone once opened.
  if (Math.max(size.width, size.height) > SPACE_IMAGE_MAX_EDGE) {
    return yield* new SpaceRejectedError({ reason: "image-too-large" });
  }
  const hash = NodeCrypto.createHash("sha256").update(bytes).digest("hex");
  return { name: SpaceImage.make(`${hash}.${format}`), bytes } satisfies CheckedSpaceImage;
});

export const makeSpaceImageFiles = Effect.fn("makeSpaceImageFiles")(function* (stateDir: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const folder = spaceImagesFolder(stateDir, path);
  return {
    /** Whole or not at all: a crash leaves a `.part`, which the next sweep takes away. */
    write: Effect.fn("SpaceImageFiles.write")(function* ({ name, bytes }: CheckedSpaceImage) {
      yield* fs.makeDirectory(folder, { recursive: true });
      const part = path.join(folder, `${name}.part`);
      yield* fs.writeFile(part, bytes);
      yield* fs.rename(part, path.join(folder, name));
    }),
    /** Removes the files no space shows any more. */
    sweep: Effect.fn("SpaceImageFiles.sweep")(function* (shown: ReadonlySet<string>) {
      if (!(yield* fs.exists(folder))) return;
      for (const file of yield* fs.readDirectory(folder)) {
        if (!shown.has(file)) yield* fs.remove(path.join(folder, file), { force: true });
      }
    }),
  };
});
