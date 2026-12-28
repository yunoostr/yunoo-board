import { BOT_PICTURE_MAX_BYTES } from "@yunoo/contracts";

import { mediaFileRevision, type OpenMediaFile } from "./MediaFile.ts";
import { pngThumbnail } from "./pngThumbnail.ts";

/** Sharp on a double-density screen up to 96 px, the largest a bot's picture is drawn. */
const BOT_AVATAR_THUMBNAIL_EDGE = 192;
const MAX_KEPT = 64;

// By file revision, and as promises: several clients opening at once shrink a picture once.
const kept = new Map<string, Promise<Buffer | null>>();

/** The small version of a bot's picture, or null when the original has to be sent. */
export function botAvatarThumbnail(file: OpenMediaFile): Promise<Buffer | null> {
  // A person can put any file in a bot's folder.
  if (file.info.size > BigInt(BOT_PICTURE_MAX_BYTES)) return Promise.resolve(null);
  const revision = mediaFileRevision(file.info);
  const known = kept.get(revision);
  if (known !== undefined) return known;
  const made = readWhole(file)
    .then((bytes) => pngThumbnail(bytes, BOT_AVATAR_THUMBNAIL_EDGE))
    .catch(() => {
      // A read that failed, such as one whose request hung up, says nothing of the picture.
      kept.delete(revision);
      return null;
    });
  kept.set(revision, made);
  if (kept.size > MAX_KEPT) kept.delete(kept.keys().next().value!);
  return made;
}

/** Reads by position, which leaves the handle where it was for whoever sends the original. */
async function readWhole(file: OpenMediaFile): Promise<Buffer> {
  const bytes = Buffer.alloc(Number(file.info.size));
  const { bytesRead } = await file.handle.read(bytes, 0, bytes.length, 0);
  return bytes.subarray(0, bytesRead);
}
