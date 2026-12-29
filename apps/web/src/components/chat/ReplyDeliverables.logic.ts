import type { ReplyFileLocation } from "@yunoo/client-runtime/state/reply-files";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import { AssetAccessError, type AssetCreateUrlResult } from "@yunoo/contracts";
import { filePreviewKind, type FilePreviewKind } from "@yunoo/shared/filePreview";
import * as Schema from "effect/Schema";
import { AsyncResult } from "effect/reactivity";
import { msg } from "gt-react";
import {
  FileArchiveIcon,
  FileIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  FilmIcon,
  GlobeIcon,
  ImageIcon,
  MusicIcon,
  PresentationIcon,
} from "lucide-react";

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

const TEXT = { Icon: FileTextIcon, label: msg({ context: "kind of file" })`Text` };
const DOCUMENT = { Icon: FileTextIcon, label: msg({ context: "kind of file" })`Document` };
const SPREADSHEET = {
  Icon: FileSpreadsheetIcon,
  label: msg({ context: "kind of file" })`Spreadsheet`,
};
const SLIDES = { Icon: PresentationIcon, label: msg({ context: "kind of file" })`Slides` };
const IMAGE = { Icon: ImageIcon, label: msg({ context: "kind of file" })`Image` };
const OTHER = { Icon: FileIcon, label: msg({ context: "kind of file" })`File` };

const PRESENTATION_BY_KIND: Record<FilePreviewKind, typeof OTHER> = {
  image: IMAGE,
  video: { Icon: FilmIcon, label: msg({ context: "kind of file" })`Video` },
  audio: { Icon: MusicIcon, label: msg({ context: "kind of file" })`Audio` },
  pdf: { Icon: FileTextIcon, label: msg({ context: "kind of file" })`PDF` },
  html: { Icon: GlobeIcon, label: msg({ context: "kind of file" })`Web page` },
  archive: { Icon: FileArchiveIcon, label: msg({ context: "kind of file" })`Archive` },
  markdown: TEXT,
  text: TEXT,
  mermaid: TEXT,
  docx: DOCUMENT,
  odt: DOCUMENT,
  rtf: DOCUMENT,
  epub: DOCUMENT,
  xlsx: SPREADSHEET,
  ods: SPREADSHEET,
  pptx: SLIDES,
  odp: SLIDES,
  font: OTHER,
  sqlite: OTHER,
  ipynb: OTHER,
  unsupported: OTHER,
};

export const fileKindPresentation = (name: string) =>
  /\.[ct]sv$/iu.test(name) ? SPREADSHEET : PRESENTATION_BY_KIND[filePreviewKind({ name })];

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
