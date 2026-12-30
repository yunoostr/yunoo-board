import { replyFileKind, type ReplyFileKind } from "@yunoo/client-runtime/reply-file-state";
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

export {
  formatFileSize,
  relocatedFileState,
  replyFileState,
  type ReplyFileState,
} from "@yunoo/client-runtime/reply-file-state";

const ICONS: Record<ReplyFileKind, typeof FileIcon> = {
  text: FileTextIcon,
  document: FileTextIcon,
  spreadsheet: FileSpreadsheetIcon,
  slides: PresentationIcon,
  image: ImageIcon,
  video: FilmIcon,
  audio: MusicIcon,
  pdf: FileTextIcon,
  web: GlobeIcon,
  archive: FileArchiveIcon,
  other: FileIcon,
};

export function fileKindPresentation(name: string) {
  const { kind, label } = replyFileKind(name);
  return { Icon: ICONS[kind], label };
}
