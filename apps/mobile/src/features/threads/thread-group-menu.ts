import type { MenuAction } from "@react-native-menu/menu";
import type { EnvironmentThreadShell } from "@yunoo/client-runtime/state/shell";
import { joinableThreadGroups } from "@yunoo/client-runtime/state/thread-list";
import type { ThreadGroup } from "@yunoo/contracts";
import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";

const JOIN = "group-join:";

/** What a pick in the group part of a thread's menu asks for. */
export type ThreadGroupChoice =
  | { readonly type: "join"; readonly groupId: string }
  | { readonly type: "new" }
  | { readonly type: "leave" };

export function threadGroupChoice(event: string): ThreadGroupChoice | null {
  if (event.startsWith(JOIN)) return { type: "join", groupId: event.slice(JOIN.length) };
  if (event === "group-new") return { type: "new" };
  return event === "group-leave" ? { type: "leave" } : null;
}

/**
 * The group part of a thread's menu, as on the desktop: the groups to join and a new one, then the
 * way out of its own. `inlineSections`: iOS draws a line before "New group…"; Android has no such
 * sections.
 */
export function threadGroupMenuActions(
  input: {
    readonly thread: Pick<EnvironmentThreadShell, "group">;
    readonly groups: ReadonlyArray<ThreadGroup>;
    readonly inlineSections: boolean;
  },
  resolve: MessageResolver = m,
): MenuAction[] {
  const grouped = input.thread.group != null;
  const joinable = joinableThreadGroups([input.thread], input.groups);
  const image = "square.grid.2x2";
  const newGroup: MenuAction = {
    id: "group-new",
    title: resolve(msg("New group…")),
    image: "plus",
  };
  return [
    joinable.length === 0
      ? {
          id: "group-new",
          title: grouped ? resolve(msg("Move to group…")) : resolve(msg("Add to group…")),
          image,
        }
      : {
          id: "groups",
          title: grouped ? resolve(msg("Move to group")) : resolve(msg("Add to group")),
          image,
          subactions: [
            ...joinable.map((group) => ({ id: `${JOIN}${group.id}`, title: group.name })),
            input.inlineSections
              ? { id: "groups-new", title: "", displayInline: true, subactions: [newGroup] }
              : newGroup,
          ],
        },
    ...(grouped
      ? [
          {
            id: "group-leave",
            title: resolve(msg("Remove from group")),
            image: "personalhotspot.slash",
          },
        ]
      : []),
  ];
}
