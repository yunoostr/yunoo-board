import {
  BOT_SKILL_IMPORT_MAX_BYTES,
  BOT_SKILL_IMPORT_MAX_FILES,
  type SkillFile,
} from "@yunoo/contracts";
import { skillHeaderText, splitSkillMarkdown } from "@yunoo/shared/skillMarkdown";
import { T, useGT } from "gt-react";
import { UploadIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import type { SkillDraft } from "./SkillEditor";

const SKILL_FILE = "SKILL.md";
const strictUtf8 = new TextDecoder("utf-8", { fatal: true });

type Picked = { readonly path: string; readonly file: File };

const asText = (bytes: Uint8Array): string | undefined => {
  try {
    return strictUtf8.decode(bytes);
  } catch {
    return undefined;
  }
};

const base64 = (bytes: Uint8Array) => {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
};

/** A name a bot can take, from the folder's name when the header has none. */
const slug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);

/** The files of a dropped folder, with paths inside it; hidden ones left out. */
async function droppedFiles(entry: FileSystemDirectoryEntry): Promise<ReadonlyArray<Picked>> {
  const walk = async (dir: FileSystemDirectoryEntry, prefix: string): Promise<Array<Picked>> => {
    const reader = dir.createReader();
    const children: Array<FileSystemEntry> = [];
    // A reader returns its entries in batches until an empty one.
    for (;;) {
      const batch = await new Promise<ReadonlyArray<FileSystemEntry>>((resolve, reject) =>
        reader.readEntries(resolve, reject),
      );
      if (batch.length === 0) break;
      children.push(...batch);
    }
    const found: Array<Picked> = [];
    for (const child of children) {
      if (child.name.startsWith(".")) continue;
      if (child instanceof FileSystemDirectoryEntry) {
        found.push(...(await walk(child, `${prefix}${child.name}/`)));
      } else if (child instanceof FileSystemFileEntry) {
        const file = await new Promise<File>((resolve, reject) => child.file(resolve, reject));
        found.push({ path: `${prefix}${child.name}`, file });
      }
    }
    return found;
  };
  return walk(entry, "");
}

/** Reads the picked files into a draft for the editor, or says what keeps it out. */
async function draftOf(
  folder: string,
  picked: ReadonlyArray<Picked>,
  problems: { readonly notASkill: string; readonly tooLarge: string },
): Promise<SkillDraft | string> {
  const files = picked.filter(
    (entry) => !entry.path.split("/").some((part) => part.startsWith(".")),
  );
  if (!files.some((entry) => entry.path === SKILL_FILE)) return problems.notASkill;
  const bytes = files.reduce((sum, entry) => sum + entry.file.size, 0);
  if (files.length > BOT_SKILL_IMPORT_MAX_FILES || bytes > BOT_SKILL_IMPORT_MAX_BYTES) {
    return problems.tooLarge;
  }
  let name = slug(folder);
  let description = "";
  const read: Array<SkillFile> = [];
  for (const entry of files.toSorted((left, right) => left.path.localeCompare(right.path))) {
    const content = new Uint8Array(await entry.file.arrayBuffer());
    const text = asText(content);
    if (entry.path === SKILL_FILE && text !== undefined) {
      const { header, body } = splitSkillMarkdown(text);
      const fields = skillHeaderText(header);
      name = slug(fields.name) || name;
      description = fields.description;
      read.unshift({ path: entry.path, content: body });
    } else {
      read.push(
        text === undefined
          ? { path: entry.path, content: base64(content), base64: true }
          : { path: entry.path, content: text },
      );
    }
  }
  return { name, description, files: read, imported: true };
}

/**
 * "Import a folder": a folder holding a SKILL.md, dropped or chosen. It opens in the editor, so it
 * is read before anything is saved, under the same limits as before.
 */
export function ImportSkillFolder(props: {
  readonly onClose: () => void;
  readonly onRead: (draft: SkillDraft) => void;
}) {
  const gt = useGT();
  const [problem, setProblem] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const problems = {
    notASkill: gt`This folder has no SKILL.md at its top.`,
    tooLarge: gt`This folder is too large to import.`,
  };
  const use = async (folder: string, picked: ReadonlyArray<Picked>) => {
    const draft = await draftOf(folder, picked, problems);
    if (typeof draft === "string") setProblem(draft);
    else props.onRead(draft);
  };
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogPopup className="sm:max-w-[560px]">
        <DialogHeader>
          <DialogTitle>
            <T>Import a folder</T>
          </DialogTitle>
          <DialogDescription>
            <T>A folder with a SKILL.md file, and what it uses.</T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div
            onDragOver={(event) => {
              event.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={(event) => {
              event.preventDefault();
              setOver(false);
              if (event.dataTransfer.items.length > 1) {
                setProblem(gt`Drop one folder at a time.`);
                return;
              }
              const entry = event.dataTransfer.items[0]?.webkitGetAsEntry();
              if (!(entry instanceof FileSystemDirectoryEntry)) {
                setProblem(gt`Drop a folder, not a file.`);
                return;
              }
              void droppedFiles(entry).then((picked) => use(entry.name, picked));
            }}
            data-over={over || undefined}
            className="flex flex-col items-center gap-3 rounded-2xl border border-dashed px-6 py-10 text-center data-over:bg-accent/40"
          >
            <UploadIcon aria-hidden className="size-6 text-muted-foreground" />
            <span className="text-sm">
              <T>Drop the folder here</T>
            </span>
            <Button variant="outline" render={<label />}>
              <T>Choose a folder</T>
              <input
                type="file"
                className="sr-only"
                // A folder, its files with their paths inside it.
                {...{ webkitdirectory: "" }}
                onChange={(event) => {
                  const list = [...(event.currentTarget.files ?? [])];
                  const folder = list[0]?.webkitRelativePath.split("/")[0] ?? "";
                  void use(
                    folder,
                    list.map((file) => ({
                      path: file.webkitRelativePath.split("/").slice(1).join("/"),
                      file,
                    })),
                  );
                }}
              />
            </Button>
          </div>
          {problem === null ? null : (
            <p role="alert" className="mt-3 text-sm text-destructive-foreground">
              {problem}
            </p>
          )}
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" onClick={props.onClose}>
            <T>Cancel</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
