import { AssetAccessError, type AssetCreateUrlResult } from "@yunoo/contracts";
import { filePreviewKind, type FilePreviewKind } from "@yunoo/shared/filePreview";
import * as Schema from "effect/Schema";
import type { AsyncResult } from "effect/reactivity";
import { msg, type Msg } from "gt-i18n";

import type { ReplyFileLocation } from "./state/replyFiles.ts";
import { squashAtomCommandFailure } from "./state/runtime.ts";

export type ReplyFileState =
  | { readonly kind: "ready"; readonly byteLength: number }
  | { readonly kind: "checking" }
  | { readonly kind: "offline"; readonly reason: string }
  | { readonly kind: "no-access" }
  | { readonly kind: "missing" }
  | { readonly kind: "outside" }
  | { readonly kind: "unreadable" };

const isAssetAccessError = Schema.is(AssetAccessError);

/** What a row can say and offer, from the server's answer to the file's own download. */
export function replyFileState<E>(
  access: {
    readonly canReadFiles: boolean;
    readonly isPending: boolean;
    readonly error: string | null;
  },
  result: AsyncResult.AsyncResult<AssetCreateUrlResult, E>,
): ReplyFileState {
  if (!access.canReadFiles) {
    if (access.isPending) return { kind: "checking" };
    return access.error === null
      ? { kind: "no-access" }
      : { kind: "offline", reason: access.error };
  }
  if (result._tag === "Initial") return { kind: "checking" };
  if (result._tag === "Success") {
    return result.value.byteLength === undefined
      ? { kind: "unreadable" }
      : { kind: "ready", byteLength: result.value.byteLength };
  }
  const error = squashAtomCommandFailure(result);
  if (!isAssetAccessError(error)) return { kind: "unreadable" };
  switch (error._tag) {
    case "AssetWorkspaceAssetNotFoundError":
      return { kind: "missing" };
    case "AssetWorkspacePathValidationError":
      return { kind: "outside" };
    default:
      return { kind: "unreadable" };
  }
}

/**
 * The row of a file that is not at the path as written, or "link" when only its link can open it.
 * Nothing is missing before the search answers, and a search that fails leaves the link.
 */
export function relocatedFileState<E>(
  location: AsyncResult.AsyncResult<ReplyFileLocation, E>,
  found: () => ReplyFileState,
): ReplyFileState | "link" {
  if (location._tag === "Initial") return { kind: "checking" };
  if (location._tag === "Failure") return location.waiting ? { kind: "checking" } : "link";
  if (location.value.kind === "link") return "link";
  return location.value.kind === "found" ? found() : { kind: "missing" };
}

const REPLY_FILE_KIND_LABELS = {
  text: msg({ context: "kind of file" })`Text`,
  document: msg({ context: "kind of file" })`Document`,
  spreadsheet: msg({ context: "kind of file" })`Spreadsheet`,
  slides: msg({ context: "kind of file" })`Slides`,
  image: msg({ context: "kind of file" })`Image`,
  video: msg({ context: "kind of file" })`Video`,
  audio: msg({ context: "kind of file" })`Audio`,
  pdf: msg({ context: "kind of file" })`PDF`,
  web: msg({ context: "kind of file" })`Web page`,
  archive: msg({ context: "kind of file" })`Archive`,
  other: msg({ context: "kind of file" })`File`,
} as const;

/** The kinds of file a reply's row tells apart; each app has an icon for each. */
export type ReplyFileKind = keyof typeof REPLY_FILE_KIND_LABELS;

const KIND_BY_PREVIEW: Record<FilePreviewKind, ReplyFileKind> = {
  image: "image",
  video: "video",
  audio: "audio",
  pdf: "pdf",
  html: "web",
  archive: "archive",
  markdown: "text",
  text: "text",
  mermaid: "text",
  docx: "document",
  odt: "document",
  rtf: "document",
  epub: "document",
  xlsx: "spreadsheet",
  ods: "spreadsheet",
  pptx: "slides",
  odp: "slides",
  font: "other",
  sqlite: "other",
  ipynb: "other",
  unsupported: "other",
};

/** A file's kind from its name, with the label to translate. */
export function replyFileKind(name: string): {
  readonly kind: ReplyFileKind;
  readonly label: string | Msg;
} {
  const kind = /\.[ct]sv$/iu.test(name)
    ? "spreadsheet"
    : KIND_BY_PREVIEW[filePreviewKind({ name })];
  return { kind, label: REPLY_FILE_KIND_LABELS[kind] };
}

/** A size in the app's language: « 12 ko » in French, "12 kB" in English. */
export function formatFileSize(byteLength: number, locale: string): string {
  const units = ["byte", "kilobyte", "megabyte", "gigabyte"] as const;
  let value = byteLength;
  let unit = 0;
  // Pick the unit after rounding, so 1023.9 kB reads "1 MB".
  while (Math.round(value) >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return new Intl.NumberFormat(locale, {
    style: "unit",
    unit: units[unit]!,
    unitDisplay: "short",
    maximumFractionDigits: unit > 1 ? 1 : 0,
  }).format(value);
}
