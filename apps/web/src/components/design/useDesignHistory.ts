import { type DesignFile, designChildren } from "@yunoo/client-runtime/state/design";
import {
  isAtomCommandOutcomeUnknown,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import {
  type DesignElement,
  DesignError,
  type DesignTarget,
  type DesignVersion,
  type EnvironmentId,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { useState } from "react";

import { isEditableFocused } from "~/lib/editableFocus";
import { randomUUID } from "~/lib/utils";
import { designEnvironment } from "~/state/design";
import { useServerConfigs } from "~/state/entities";
import { useEnvironmentQuery } from "~/state/query";
import { useAtomCommand } from "~/state/use-atom-command";

import { showDesignPage, useShownDesignPage } from "./designCameras";
import type { useDesignFile } from "./useDesignFile";

const isDesignError = Schema.is(DesignError);

/** Waits between two tries whose answer was lost, in milliseconds. The person then decides. */
const RETRY_WAITS = [500, 1500, 4000, 8000];

/** Whether the environment keeps versions of its designs. Older ones do not. */
export function useDesignVersionsKnown(environmentId: EnvironmentId): boolean {
  const config = useServerConfigs().get(environmentId);
  return config?.environment.capabilities.designVersions === true;
}

export type DesignHistoryFailure =
  /** Someone drew since the person last saw the present drawing. */
  | "changed"
  /** It is too old, and was forgotten. */
  | "gone"
  | "refused"
  /** No answer: it may be done. */
  | "lost";

interface Looking {
  readonly version: DesignVersion;
  /**
   * The present drawing as the person last saw it: what came after is not theirs to undo. Null until
   * their own last changes are saved, which the version waits for.
   */
  readonly seenRevision: number | null;
  /** The file's revision that has the restored version, once the server saved it. */
  readonly restoredAt: number | null;
}

/** The history of a design: its versions, the one being looked at, and what can be done with it. */
export function useDesignHistory({
  environmentId,
  target,
  fileKey,
  design,
}: {
  readonly environmentId: EnvironmentId;
  readonly target: DesignTarget;
  readonly fileKey: string;
  readonly design: ReturnType<typeof useDesignFile>;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [chosen, setChosen] = useState<Looking | null>(null);
  const [work, setWork] = useState<"restore" | "copy" | null>(null);
  const [failure, setFailure] = useState<DesignHistoryFailure | null>(null);
  const shownPageId = useShownDesignPage(fileKey);
  const { file } = design;
  const revision = file?.revision ?? null;

  const list = useEnvironmentQuery(
    isOpen ? designEnvironment.versions({ environmentId, input: { target } }) : null,
  );

  // Until the restored drawing is here, the version stays: the one it replaces would flash.
  const isBack =
    chosen !== null &&
    chosen.restoredAt !== null &&
    revision !== null &&
    revision >= chosen.restoredAt;
  const looking = isBack ? null : chosen;
  // The elements are the file's own once nothing changed here is still on its way.
  const isSaved = file !== null && design.elements === file.elements;
  if (chosen !== null && chosen.seenRevision === null && isSaved) {
    setChosen({ ...chosen, seenRevision: file.revision });
  }
  const versionAt = looking && {
    target,
    versionId: looking.version.id,
    revision: looking.version.revision,
  };
  const past = useEnvironmentQuery(
    versionAt && designEnvironment.version({ environmentId, input: versionAt }),
  );
  const pastFile = past.data;

  const restoreVersion = useAtomCommand(designEnvironment.restoreVersion, { reportFailure: false });
  const copyVersion = useAtomCommand(designEnvironment.copyVersion, { reportFailure: false });

  const lookAt = (version: DesignVersion | null) => {
    // What is being typed is sent now: a touch on the list leaves the focus in the field.
    const typing = document.activeElement;
    if (version !== null && typing instanceof HTMLElement && isEditableFocused(typing)) {
      typing.blur();
    }
    setFailure(null);
    setChosen(
      version === null
        ? null
        : { version, seenRevision: looking?.seenRevision ?? null, restoredAt: null },
    );
  };

  /** The same batch again after a lost answer: the server does it once. */
  const send = async <Result extends Awaited<ReturnType<typeof restoreVersion>>>(
    attempt: () => Promise<Result>,
  ) => {
    for (let lost = 0; ; lost++) {
      const result = await attempt();
      if (result._tag === "Success") return result.value;
      const error = isAtomCommandOutcomeUnknown(result) ? null : squashAtomCommandFailure(result);
      if (isDesignError(error)) {
        const { reason } = error;
        setFailure(reason === "conflict" ? "changed" : reason === "not-found" ? "gone" : "refused");
        return null;
      }
      const wait = RETRY_WAITS[lost];
      if (wait === undefined) {
        setFailure("lost");
        return null;
      }
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  };
  const run = async (kind: "restore" | "copy", action: () => Promise<void>) => {
    if (work !== null) return;
    setWork(kind);
    setFailure(null);
    await action();
    setWork(null);
  };

  const restore = () =>
    run("restore", async () => {
      if (looking === null || versionAt === null) return;
      const { seenRevision } = looking;
      if (seenRevision === null) return;
      const input = { ...versionAt, seenRevision, batchId: randomUUID() };
      const saved = await send(() => restoreVersion({ environmentId, input }));
      if (saved === null) return;
      setChosen((now) =>
        now?.version.id === looking.version.id ? { ...now, restoredAt: saved.revision } : now,
      );
    });

  const pages = pastFile === null ? [] : designChildren(pastFile.elements, null);
  const page = pages.find(({ id }) => id === shownPageId) ?? pages[0] ?? null;
  const copy = (nameOf: (page: DesignElement) => string) =>
    run("copy", async () => {
      if (versionAt === null || page === null) return;
      const name = nameOf(page).slice(0, 200);
      const input = { ...versionAt, pageId: page.id, name, batchId: randomUUID() };
      const saved = await send(() => copyVersion({ environmentId, input }));
      if (saved === null) return;
      const [copyId] = Object.keys(saved.versions);
      if (copyId !== undefined) showDesignPage(fileKey, copyId);
      setChosen((now) =>
        now?.version.id === versionAt.versionId ? { ...now, restoredAt: saved.revision } : now,
      );
    });

  const isPast = looking !== null && looking.seenRevision !== null && pastFile !== null;
  return {
    isOpen,
    toggle: (open: boolean) => {
      setIsOpen(open);
      if (!open) lookAt(null);
    },
    isReady: file !== null,
    /** Null until the server said. */
    versions: list.data?.versions ?? null,
    listFailed: list.error !== null && list.data === null,
    retryList: list.refresh,
    looking: looking?.version ?? null,
    /** The version is on the canvas, not only asked for. */
    isPast,
    /** Why the version could not be read. */
    readFailure:
      past.error === null || pastFile !== null
        ? null
        : isDesignError(past.failure) && past.failure.reason === "not-found"
          ? ("gone" as const)
          : ("failed" as const),
    retryRead: past.refresh,
    lookAt,
    work,
    failure,
    restore,
    copy,
    /** What the canvas shows. A version takes no change, whatever still tries. */
    shown: isPast ? pastDesign(design, pastFile) : design,
  };
}

/** An older drawing on the canvas, in place of the present one. */
export const pastDesign = (
  design: ReturnType<typeof useDesignFile>,
  file: DesignFile,
): ReturnType<typeof useDesignFile> => ({
  ...design,
  file,
  elements: file.elements,
  change: () => {},
  turn: () => null,
});
