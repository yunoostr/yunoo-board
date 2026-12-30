import type { DesignElements } from "@yunoo/client-runtime/state/design";
import { resolveAssetUrl } from "@yunoo/client-runtime/state/assets";
import { attachmentUploadError } from "@yunoo/client-runtime/state/attachment-uploads";
import {
  isAssetAttachmentNotFoundFailure,
  runAttachmentUploadCycle,
} from "@yunoo/client-runtime/state/attachments";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import {
  DESIGN_FONT_LIMITS,
  type DesignAssetProblem,
  DesignError,
  type DesignTarget,
  type EnvironmentId,
} from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { createContext, useEffect, useEffectEvent } from "react";

import { appAtomRegistry } from "~/rpc/atomRegistry";
import { assetEnvironment } from "~/state/assets";
import { attachmentEnvironment } from "~/state/attachments";
import { designEnvironment } from "~/state/design";
import { useServerConfigs } from "~/state/entities";
import { readPreparedConnection } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { useAtomQueryRunner } from "~/state/use-atom-query-runner";

import type { CopiedDesign } from "../designClipboard";
import { type ImportedFont, importedFont } from "./designFonts";
import {
  type FontBytes,
  importedState,
  isFont,
  keepImportedFont,
  readImportedFont,
} from "./importedFonts";
import { importedFontsOf } from "./fontsOfText";

const isDesignError = Schema.is(DesignError);
/** Between two tries of a font that did not come in, in milliseconds. */
const RETRY = 10_000;
const TIMEOUT = 5 * 60_000;

/** `failed` when it is not the file: the connection, or the server. */
export type FontProblem = DesignAssetProblem | "failed";

export interface DesignFontFiles {
  /** Those the file is written with. */
  readonly imported: ReadonlyArray<ImportedFont>;
  /** Returns whether it can be drawn with. */
  readonly read: (font: ImportedFont) => Promise<boolean>;
  /** Null for a server that keeps no fonts. */
  readonly add: ((file: File) => Promise<ImportedFont | FontProblem>) | null;
  /** Takes the fonts of a copy from the design it was made in. Null when they are all here. */
  readonly bring: (copied: CopiedDesign) => Promise<null | "failed" | "elsewhere"> | null;
}
/** Null where there is no design to keep one beside. */
export const DesignFontFilesContext = createContext<DesignFontFiles | null>(null);

async function upload(url: string, bytes: ArrayBuffer) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream" },
    body: bytes,
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (!response.ok) throw new Error(`The upload answered ${response.status}`);
}

/** Brings in the imported fonts that the shown texts are written with, and takes new ones. */
export function useDesignFontFiles(
  environmentId: EnvironmentId,
  target: DesignTarget,
  elements: DesignElements | null,
): DesignFontFiles {
  const createUrl = useAtomQueryRunner(assetEnvironment.createUrl, {
    reportFailure: false,
    refresh: true,
  });
  const addAsset = useAtomCommand(designEnvironment.addAsset, { reportFailure: false });
  const canAdd =
    useServerConfigs().get(environmentId)?.environment.capabilities.designFonts === true;
  const imported = importedFontsOf(elements?.values() ?? []);

  const addressOf = (relativeUrl: string) => {
    const connection = readPreparedConnection(environmentId);
    return connection === null ? null : resolveAssetUrl(connection.httpBaseUrl, relativeUrl);
  };
  const download = async (asset: string): Promise<FontBytes | null> => {
    const resource = { _tag: "design-asset", target, asset } as const;
    const made = await createUrl({ environmentId, input: { resource } });
    if (made._tag === "Failure") {
      const error = squashAtomCommandFailure(made);
      if (isAssetAttachmentNotFoundFailure(error)) return null;
      throw error;
    }
    const url = addressOf(made.value.relativeUrl);
    if (url === null) throw new Error("Not connected");
    const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT) });
    // The design has just said that it holds it: whatever this is, it may pass.
    if (!response.ok) throw new Error(`The font answered ${response.status}`);
    return {
      bytes: await response.arrayBuffer(),
      mimeType: response.headers.get("Content-Type") ?? "font/woff2",
    };
  };
  const read = async (font: ImportedFont) => {
    await readImportedFont(font, () => download(font.asset));
    return importedState(font.asset) === "ready";
  };

  const readAll = useEffectEvent(() => {
    for (const font of imported) void read(font);
  });
  const wanted = imported.map(({ asset }) => asset).join();
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the fonts of the page are the browser's, and come in later
  useEffect(() => {
    if (wanted === "") return;
    readAll();
    const timer = setInterval(readAll, RETRY);
    return () => clearInterval(timer);
  }, [wanted]);

  const add = async (file: File): Promise<ImportedFont | FontProblem> => {
    if (file.size > DESIGN_FONT_LIMITS.bytes) return "too-large";
    const bytes = await file.arrayBuffer().catch(() => null);
    if (bytes === null) return "gone";
    if (!(await isFont(bytes))) return "unknown-type";
    const uploaded = await Effect.runPromise(
      runAttachmentUploadCycle({
        registry: appAtomRegistry,
        createUploadUrl: attachmentEnvironment.createUploadUrl,
        remove: attachmentEnvironment.remove,
        environmentId,
        upload: {
          type: "file",
          name: "font",
          mimeType: "application/octet-stream",
          sizeBytes: bytes.byteLength,
        },
        resolveUploadUrl: addressOf,
        transport: (url) =>
          Effect.tryPromise({ try: () => upload(url, bytes), catch: attachmentUploadError }),
      }),
    );
    if (uploaded.status === "failed") return "failed";
    const from = { type: "upload", attachmentId: uploaded.attachmentId } as const;
    const kept = await addAsset({ environmentId, input: { target, use: "font", from } });
    if (kept._tag === "Failure") {
      const error = squashAtomCommandFailure(kept);
      return (isDesignError(error) ? error.problem : undefined) ?? "failed";
    }
    const { asset, mimeType, font } = kept.value;
    if (font === undefined) return "failed";
    // What it is called when it does not say so itself.
    const name = font.name || file.name.replace(/\.[^.]*$/, "").slice(0, 100) || "Font";
    const added = importedFont(name, { ...font, asset });
    await keepImportedFont(added, { bytes, mimeType });
    return added;
  };

  const bring: DesignFontFiles["bring"] = ({ from, elements: copied }) => {
    const isHere = new Set(imported.map(({ asset }) => asset));
    const missing = importedFontsOf(copied).filter(({ asset }) => !isHere.has(asset));
    if (missing.length === 0 || from === undefined) return null;
    if (from.environmentId !== environmentId) return Promise.resolve("elsewhere");
    // The design it was cut in may be this one, where no text has that font any more.
    if (JSON.stringify(from.target) === JSON.stringify(target)) return null;
    const { target: holder } = from;
    return Promise.all(
      missing.map(({ asset }) =>
        addAsset({
          environmentId,
          input: { target, use: "font", from: { type: "design", target: holder, asset } },
        }),
      ),
    ).then((kept) => (kept.every(({ _tag }) => _tag === "Success") ? null : "failed"));
  };

  return { imported, read, bring, add: canAdd ? add : null };
}
