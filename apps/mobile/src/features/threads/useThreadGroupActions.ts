import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@yunoo/client-runtime/errors";
import { isLostTransportCause } from "@yunoo/client-runtime/rpc";
import type { EnvironmentThreadShell } from "@yunoo/client-runtime/state/shell";
import { listedThreadGroups, threadGroupNamed } from "@yunoo/client-runtime/state/thread-list";
import type { EnvironmentId, ThreadGroup } from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import * as Haptics from "expo-haptics";
import { msg } from "gt-react-native";
import { useMemo } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../i18n/messages";
import { uuidv4 } from "../../lib/uuid";
import { useStableCallback } from "../../lib/useStableCallback";
import { appAtomRegistry } from "../../state/atom-registry";
import { ENVIRONMENT_REQUEST_INTERRUPTED } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { threadRowPermissionsAtom } from "../../state/thread-row-permissions-atom";
import { environmentThreadShells, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import type { ThreadGroupChoice } from "./thread-group-menu";

const GROUP_NAME_MAX_LENGTH = 80;

interface GroupChange {
  readonly thread: EnvironmentThreadShell;
  readonly group: ThreadGroup | null;
}

function failureText(cause: Cause.Cause<unknown>): string {
  // The server may have applied it: only the list tells, once it is back.
  if (isLostTransportCause(cause)) return m(ENVIRONMENT_REQUEST_INTERRUPTED);
  return (
    errorDisplayMessage(Cause.squash(cause), m) ?? m(msg("Check the connection and try again."))
  );
}

/** The name as it is saved, or null, once said why, when it cannot be a group's. */
function groupName(typed: string, failureTitle: string): string | null {
  const name = typed.trim();
  if (name !== "" && name.length <= GROUP_NAME_MAX_LENGTH) return name;
  Dialog.alert(
    failureTitle,
    m(msg`A group's name has 1 to ${{ max: GROUP_NAME_MAX_LENGTH }} characters.`),
  );
  return null;
}

/** Every thread of the group, on any machine and of any bot, as it is now. */
const membersOf = (group: ThreadGroup) =>
  appAtomRegistry
    .get(environmentThreadShells.threadShellsAtom)
    .filter((thread) => thread.group?.id === group.id);

export interface ThreadGroupActions {
  /** The groups of the threads the app lists, by name. */
  readonly groups: ReadonlyArray<ThreadGroup>;
  readonly changeThread: (thread: EnvironmentThreadShell, choice: ThreadGroupChoice) => void;
  readonly renameGroup: (group: ThreadGroup) => void;
  readonly dissolveGroup: (group: ThreadGroup) => void;
}

/**
 * What the menus of an environment's threads and groups do; null while that machine keeps groups
 * off or lets this phone only read. Nothing here waits for the network: a change
 * that cannot be sent says so and is dropped, so it never goes out once the machine is back.
 */
export function useThreadGroupActions(environmentId: EnvironmentId): ThreadGroupActions | null {
  const enabled = useAtomValue(serverEnvironment.threadGroupsEnabledAtom(environmentId));
  const permitted = useAtomValue(
    threadRowPermissionsAtom,
    (permissions) => permissions.get(environmentId)?.canOperateThread === true,
  );
  const shells = useAtomValue(environmentThreadShells.visibleThreadShellsAtom);
  const groups = useMemo(() => listedThreadGroups(shells), [shells]);
  const setGroup = useAtomCommand(threadEnvironment.setGroup, { reportFailure: false });

  const apply = async (changes: ReadonlyArray<GroupChange>, failureTitle: string) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const results = await Promise.all(
      changes.map(({ thread, group }) =>
        setGroup({
          environmentId: thread.environmentId,
          // A thread that changed group since the user saw it keeps its newer group.
          input: { threadId: thread.id, group, expectedGroup: thread.group ?? null },
        }),
      ),
    );
    const causes = results.flatMap((result) => (result._tag === "Failure" ? [result.cause] : []));
    if (causes.length === 0) return;
    Dialog.alert(
      causes.length === results.length ? failureTitle : m(msg("Some threads could not be updated")),
      failureText(causes[0]!),
    );
  };

  const changeThread = useStableCallback(
    (thread: EnvironmentThreadShell, choice: ThreadGroupChoice) => {
      const failureTitle = m(msg("Could not change the thread's group"));
      if (choice.type === "leave") {
        void apply([{ thread, group: null }], failureTitle);
        return;
      }
      if (choice.type === "join") {
        const group = groups.find(({ id }) => id === choice.groupId);
        if (group !== undefined) void apply([{ thread, group }], failureTitle);
        return;
      }
      Dialog.prompt({
        title: m(msg({ context: "title, names a new group of threads" })`New group`),
        placeholder: m(msg("Group name")),
        initialValue: "",
        confirmText: m(msg({ context: "verb, confirms a new group of threads" })`Create`),
        onConfirm: (typed) => {
          const title = m(msg("Could not create the group"));
          const name = groupName(typed, title);
          if (name === null) return;
          const group = threadGroupNamed(groups, name) ?? { id: uuidv4(), name };
          void apply([{ thread, group }], title);
        },
      });
    },
  );
  const renameGroup = useStableCallback((group: ThreadGroup) =>
    Dialog.prompt({
      title: m(msg("Rename group")),
      initialValue: group.name,
      confirmText: m(msg({ context: "verb, confirms renaming a group of threads" })`Rename`),
      onConfirm: (typed) => {
        const title = m(msg("Could not rename the group"));
        const name = groupName(typed, title);
        if (name === null || name === group.name) return;
        const renamed = { id: group.id, name };
        void apply(
          membersOf(group).map((thread) => ({ thread, group: renamed })),
          title,
        );
      },
    }),
  );
  const dissolveGroup = useStableCallback((group: ThreadGroup) =>
    Dialog.confirm({
      title: m(msg("Ungroup threads")),
      message: m(msg("Only the group goes away. Its threads stay, and those at work go on.")),
      confirmText: m(msg({ context: "verb, confirms taking all threads out of a group" })`Ungroup`),
      onConfirm: () =>
        void apply(
          membersOf(group).map((thread) => ({ thread, group: null })),
          m(msg("Could not ungroup the threads")),
        ),
    }),
  );
  return enabled && permitted ? { groups, changeThread, renameGroup, dissolveGroup } : null;
}
