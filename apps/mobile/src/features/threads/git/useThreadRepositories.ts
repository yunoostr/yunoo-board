import { formatDiffCount } from "@yunoo/client-runtime/diff-count";
import { useAtomValue } from "@effect/atom-react";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import {
  addableTaskFolderRepositories,
  pinnableThreadRepositories,
  repositorySectionSummary,
  THREAD_REPOSITORY_SECTIONS_VISIBLE,
  threadChangedRepositories,
  threadRepositorySections,
  type PinnedThreadRepository,
  type RepositorySectionSummary,
  type ThreadRepositorySection,
  type ThreadRepositorySections,
} from "@yunoo/client-runtime/state/thread-repositories";
import {
  AuthFilesystemReadScope,
  type EnvironmentId,
  type ProjectId,
  type ScopedThreadRef,
  type TaskFolder,
} from "@yunoo/contracts";
import { msg, useGT, useMessages, plural, part } from "gt-react-native";
import { useState } from "react";

import * as Dialog from "../../../components/ui/Dialog";
import type { MessageResolver } from "../../../i18n/messages";
import { filesystemEnvironment } from "../../../state/filesystem";
import { useEnvironmentQuery } from "../../../state/query";
import { useEnvironmentScope } from "../../../state/session";
import {
  pinRepositoryToThread,
  useThreadRepositoryPins,
} from "../../../state/thread-repository-pins";
import { useAtomCommand } from "../../../state/use-atom-command";
import { useQuietThreadStructure } from "../../../state/use-thread-detail";
import { vcsEnvironment } from "../../../state/vcs";

function repositoryRowDescription(
  summary: RepositorySectionSummary | null,
  error: string | null,
  resolve: MessageResolver,
): string {
  if (summary === null) return error ?? resolve(msg("Checking status"));
  if (!summary.isRepository) return resolve(msg("Not a Git repository"));
  const branch = summary.branch ?? resolve(msg("Detached HEAD"));
  if (summary.changedFiles === 0) return resolve(msg`${{ branch }} · Clean`);
  return resolve(
    msg`${{ branch }} · ${plural(
      { count: summary.changedFiles },
      {
        one: part`${{ count: summary.changedFiles }} file`,
        other: part`${{ count: summary.changedFiles }} files`,
      },
    )} · +${{ insertions: formatDiffCount(summary.insertions) }} −${{ deletions: formatDiffCount(summary.deletions) }}`,
  );
}

/** What the row of one repository says. */
export function useRepositoryRow(environmentId: EnvironmentId, section: ThreadRepositorySection) {
  // Local status only: a remote read for every listed repository would fetch on a timer. The
  // repository opened for actions holds the full subscription, and its remote updates land here.
  const status = useEnvironmentQuery(
    vcsEnvironment.status({
      environmentId,
      input: { cwd: section.cwd, includeRemote: false },
    }),
  );
  const summary = repositorySectionSummary(status.data);
  const resolve = useMessages();
  return {
    description: repositoryRowDescription(summary, status.error, resolve),
    detail:
      summary?.isRepository && summary.pullRequest ? `#${summary.pullRequest.number}` : undefined,
  };
}

/** The repositories that can still be added, or why none is listed. Reads the folder list. */
export function useOtherRepositories(props: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly threadCwd: string | null;
  readonly taskFolder: TaskFolder | null;
  readonly sections: ThreadRepositorySections;
}): { readonly repositories: ReadonlyArray<PinnedThreadRepository>; readonly note: string | null } {
  const gt = useGT();
  const folders = useEnvironmentQuery(
    filesystemEnvironment.listFolders({
      environmentId: props.environmentId,
      input: { projectId: props.projectId },
    }),
  );
  if (folders.data === null) {
    return { repositories: [], note: folders.error ?? gt`Loading repositories…` };
  }
  const repositories =
    props.taskFolder === null
      ? pinnableThreadRepositories({
          folders: folders.data.folders,
          sections: props.sections,
          threadCwd: props.threadCwd,
        })
      : addableTaskFolderRepositories({
          folders: folders.data.folders,
          taskFolder: props.taskFolder,
        });
  return { repositories, note: repositories.length === 0 ? gt`No other repositories` : null };
}

export interface ThreadRepositoriesProps {
  readonly threadRef: ScopedThreadRef;
  readonly projectId: ProjectId;
  /** The thread's own folder, which has its own Git controls when it is a repository. */
  readonly threadCwd: string | null;
  /**
   * The thread's task folder. Its repositories are then the only ones listed, each bound to the
   * thread's own worktree of it, and adding one creates that worktree.
   */
  readonly taskFolder: TaskFolder | null;
  /** False when the thread reaches no tracked repository: it lists only what it changed. */
  readonly reachesTracked: boolean;
  readonly onTaskFolderChange: () => void;
  /** Says so when no repository is listed, instead of leaving the section blank. */
  readonly explainsEmpty: boolean;
  readonly onOpen: (section: ThreadRepositorySection) => void;
}

/**
 * The tracked repositories a thread changed or the user added, or the worktrees in its task
 * folder, and how to add another. Null when there is nothing to list or add.
 */
export function useThreadRepositories(props: ThreadRepositoriesProps) {
  const { threadRef, taskFolder } = props;
  const gt = useGT();
  const structure = useQuietThreadStructure(threadRef);
  const pinned = useThreadRepositoryPins(threadRef);
  const canReadFiles = useEnvironmentScope(threadRef.environmentId, AuthFilesystemReadScope);
  const [showAll, setShowAll] = useState(false);
  const [isPickerOpen, setIsPickerOpen] = useState(false);
  const canAddWorktree = useAtomValue(
    filesystemEnvironment.addTaskFolderRepository.permissionAtom(threadRef.environmentId),
  );
  const addTaskFolderRepository = useAtomCommand(filesystemEnvironment.addTaskFolderRepository, {
    reportFailure: false,
  });
  const [addingName, setAddingName] = useState<string | null>(null);

  const sections = threadRepositorySections({
    changed: structure === null ? [] : threadChangedRepositories(structure.projection),
    pinned,
    threadCwd: props.threadCwd,
    showAll,
    taskFolder,
    reachesTracked: props.reachesTracked,
  });
  const addWorktree = async (repository: PinnedThreadRepository) => {
    if (addingName !== null) return;
    setAddingName(repository.name);
    setIsPickerOpen(false);
    const result = await addTaskFolderRepository({
      environmentId: threadRef.environmentId,
      input: { threadId: threadRef.threadId, repositoryPath: repository.repositoryPath },
    });
    setAddingName(null);
    if (result._tag === "Failure") {
      if (isAtomCommandInterrupted(result)) return;
      const error = squashAtomCommandFailure(result);
      Dialog.alert(
        gt`Could not add ${{ name: repository.name }}`,
        error instanceof Error ? error.message : String(error),
      );
      return;
    }
    props.onTaskFolderChange();
    setShowAll(true);
  };
  const offersPicker =
    props.reachesTracked && canReadFiles && (taskFolder === null || canAddWorktree);
  const explainsEmpty =
    sections.visible.length === 0 && props.explainsEmpty && props.reachesTracked;
  if (sections.visible.length === 0 && !explainsEmpty && !offersPicker) return null;
  const foldable =
    sections.hidden.length > 0 ||
    (showAll && sections.visible.length > THREAD_REPOSITORY_SECTIONS_VISIBLE);

  return {
    /** Why no repository is listed. */
    emptyNote: explainsEmpty
      ? taskFolder === null
        ? gt`Repositories appear here once this thread changes them.`
        : gt`This thread has no repository worktrees yet.`
      : null,
    sections,
    fold: foldable
      ? {
          open: showAll,
          label: showAll ? gt`Show fewer` : gt`Show ${{ count: sections.hidden.length }} more`,
          toggle: () => setShowAll((current) => !current),
        }
      : null,
    picker: offersPicker
      ? {
          open: isPickerOpen,
          label:
            addingName === null
              ? gt`Other repositories…`
              : gt`Adding a worktree of ${{ name: addingName }}…`,
          description:
            isPickerOpen || addingName !== null
              ? undefined
              : taskFolder === null
                ? gt`Add a tracked repository to this thread`
                : gt`Add a worktree of a tracked repository`,
          disabled: addingName !== null,
          toggle: () => setIsPickerOpen((current) => !current),
          pick: (repository: PinnedThreadRepository) => {
            if (taskFolder !== null) {
              void addWorktree(repository);
              return;
            }
            pinRepositoryToThread(threadRef, repository);
            // Pins beyond the visible few would land folded away, out of sight.
            if (pinned.length >= THREAD_REPOSITORY_SECTIONS_VISIBLE) setShowAll(true);
            setIsPickerOpen(false);
          },
        }
      : null,
  };
}
