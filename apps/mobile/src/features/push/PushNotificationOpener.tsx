import { useAtomValue } from "@effect/atom-react";
import { StackActions } from "@react-navigation/native";
import { useEffect, useRef } from "react";

import { rootNavigationRef } from "../../lib/rootNavigation";
import { useInboxEnvironmentLoaded, useInboxItem } from "../../state/inbox";
import { useEnvironmentPresentation } from "../../state/presentation";
import { useConnectionsReady } from "../../state/workspace";
import { useSelectWorkspaceTab } from "../layout/workspace/useSelectWorkspaceTab";
import { notificationDestination, type NotificationTarget } from "./notificationOpening";
import { pendingNotificationTargetAtom } from "./pushNotificationRuntime";
import { appAtomRegistry } from "../../state/atom-registry";

function OpenNotificationTarget(props: { readonly target: NotificationTarget }) {
  const { environmentId, itemId, threadId } = props.target;
  const connectionsReady = useConnectionsReady();
  const { presentation } = useEnvironmentPresentation(environmentId);
  const item = useInboxItem(environmentId, itemId);
  const listLoaded = useInboxEnvironmentLoaded(environmentId);
  const selectTab = useSelectWorkspaceTab();
  const opened = useRef(false);
  const destination = notificationDestination({
    connectionsReady,
    environment: presentation === null ? null : { enabled: presentation.entry.enabled },
    phase: presentation?.connection.phase ?? null,
    listLoaded,
    item: item?.item ?? null,
  });

  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- opens the page a tapped notification names once the connections can tell where it leads, then forgets the tap
  useEffect(() => {
    if (destination === "wait" || opened.current) return;
    opened.current = true;
    appAtomRegistry.set(pendingNotificationTargetAtom, null);
    // The tab goes under the page, so Back returns to the Inbox.
    selectTab("inbox");
    if (destination === "inbox") return;
    rootNavigationRef.dispatch(
      destination === "item"
        ? StackActions.push("InboxItem", { environmentId, itemId })
        : StackActions.push("Thread", { environmentId, threadId }),
    );
  }, [destination, environmentId, itemId, threadId, selectTab]);
  return null;
}

/** Opens the page of a tapped notification, once the app is ready to say where it leads. */
export function PushNotificationOpener() {
  const target = useAtomValue(pendingNotificationTargetAtom);
  return target === null ? null : <OpenNotificationTarget target={target} />;
}
