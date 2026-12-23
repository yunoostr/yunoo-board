import type { ScopedThreadRef } from "@yunoo/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useGT } from "gt-react";

import { ComposerHandleContext } from "../../composerHandleContext";
import type { SideChatParentPanel } from "../../lib/sideChatPane";
import { useQuietThreadShell } from "../../state/entities";
import { useEnvironmentShellHasSnapshot } from "../../state/shell";
import { buildThreadRouteParams } from "../../threadRoutes";
import ChatView from "../ChatView";
import { BackgroundThreadContext } from "../chat/backgroundThread";

/**
 * A thread inside a window of the Atelier: the same chat as anywhere, composer, questions and
 * approvals included. Its diffs and shell commands open the full thread.
 */
export function EmbeddedThread(props: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const navigate = useNavigate();
  const shell = useQuietThreadShell(props.threadRef);
  const snapshotLoaded = useEnvironmentShellHasSnapshot(props.threadRef.environmentId);
  const openFull = () =>
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(props.threadRef),
    });
  const panel: SideChatParentPanel = {
    hostRef: props.threadRef,
    openToolDiff: openFull,
    runShellCommand: openFull,
  };
  return shell === null ? (
    <p className="p-3 text-sm text-muted-foreground" role="status">
      {snapshotLoaded ? gt`This thread is no longer there.` : gt`Loading the thread…`}
    </p>
  ) : (
    // The attribute is how the embedded chat knows the keyboard is meant for it.
    <div data-side-chat-pane className="flex min-h-0 flex-1 flex-col">
      <BackgroundThreadContext value>
        <ComposerHandleContext value={null}>
          <ChatView
            environmentId={props.threadRef.environmentId}
            threadId={props.threadRef.threadId}
            routeKind="server"
            embedded={panel}
          />
        </ComposerHandleContext>
      </BackgroundThreadContext>
    </div>
  );
}
