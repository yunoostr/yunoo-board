import { useAtomValue } from "@effect/atom-react";
import { StackActions } from "@react-navigation/native";
import { useEffect, useRef, useState } from "react";

import { rootNavigationRef, whenRootNavigationReady } from "../../lib/rootNavigation";
import { useInboxEnvironmentLoaded, useInboxItem } from "../../state/inbox";
import { useEnvironmentPresentation } from "../../state/presentation";
import { useConnectionsReady } from "../../state/workspace";
import { useSelectWorkspaceTab } from "../layout/workspace/useSelectWorkspaceTab";
import { selectWorkspaceDetail } from "../layout/workspace/workspace-detail-selection";
import { useNewFrame } from "../../new-design/frame/new-frame-context";
import { closeOpenSheets } from "../../new-design/open-sheets";
import { inboxItemThread } from "../inbox/inbox-item-route";
import {
  LIST_WAIT_LIMIT_MS,
  notificationDestination,
  type NotificationDestination,
} from "./notificationOpening";
import { pendingNotificationAtom, type PendingNotification } from "./pushNotificationRuntime";
import { appAtomRegistry } from "../../state/atom-registry";

/** Resolves once the frame that follows what was just dispatched has been laid out. */
const afterLayout = () =>
  new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });

function OpenNotificationTarget(props: { readonly pending: PendingNotification }) {
  const { target, launchedApp } = props.pending;
  const { environmentId, itemId, threadId } = target;
  const connectionsReady = useConnectionsReady();
  const { presentation } = useEnvironmentPresentation(environmentId);
  const item = useInboxItem(environmentId, itemId);
  const listLoaded = useInboxEnvironmentLoaded(environmentId);
  const selectTab = useSelectWorkspaceTab();
  // In the new design a line of the Inbox opens its conversation, and so does its notification.
  const opensThread = useNewFrame() && item !== null;
  const opened = useRef(false);
  const [waitedTooLong, setWaitedTooLong] = useState(false);
  const destination = notificationDestination({
    connectionsReady,
    environment: presentation === null ? null : { enabled: presentation.entry.enabled },
    phase: presentation?.connection.phase ?? null,
    listLoaded,
    waitedTooLong,
    item: item?.item ?? null,
  });

  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a list that does not come must not hold the tap: the item's page can show loading or the failure
  useEffect(() => {
    const timer = setTimeout(() => setWaitedTooLong(true), LIST_WAIT_LIMIT_MS);
    return () => clearTimeout(timer);
  }, []);

  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- opens the page a tapped notification names once the connections can tell where it leads, then forgets the tap
  useEffect(() => {
    if (destination === "wait" || opened.current) return;
    opened.current = true;
    appAtomRegistry.set(pendingNotificationAtom, null);
    void openDestination(destination, launchedApp);

    async function openDestination(
      where: Exclude<NotificationDestination, "wait">,
      launched: boolean,
    ) {
      // The tab goes under the page, so Back returns to the Inbox. Right after a launch the tabs
      // are still settling, and a tab selected or a page pushed in that tick is lost.
      if (launched) await afterLayout();
      // A sheet of the new design would stay over the page that opens.
      const sheetsGone = closeOpenSheets();
      if (sheetsGone !== null) await sheetsGone;
      selectTab("inbox");
      if (where === "inbox") return;
      if (launched) await afterLayout();
      rootNavigationRef.dispatch(
        opensThread
          ? selectWorkspaceDetail(inboxItemThread(environmentId, { id: itemId, threadId }))
          : where === "item"
            ? selectWorkspaceDetail({ name: "InboxItem", params: { environmentId, itemId } })
            : StackActions.push("Thread", { environmentId, threadId }),
      );
    }
  }, [destination, launchedApp, environmentId, itemId, threadId, selectTab, opensThread]);
  return null;
}

/** Opens the page of a tapped notification, once the app is ready to say where it leads. */
export function PushNotificationOpener() {
  const pending = useAtomValue(pendingNotificationAtom);
  const [navigationReady, setNavigationReady] = useState(rootNavigationRef.isReady());
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a tap that launches the app is read before the navigation container is ready, and dispatching then throws
  useEffect(() => {
    if (!navigationReady) whenRootNavigationReady(() => setNavigationReady(true));
  }, [navigationReady]);
  return pending === null || !navigationReady ? null : <OpenNotificationTarget pending={pending} />;
}
