import { useAtomValue } from "@effect/atom-react";
import { lazy, Suspense, useEffect } from "react";

import { defineChunk, useLoadedChunk } from "../lib/chunk";
import { appAtomRegistry } from "../rpc/atomRegistry";
import {
  closeAddProjectToMachine,
  useAddProjectToMachineRequest,
} from "../state/addProjectToMachineRequest";
import { threadHandoffDialogThreadAtom } from "../state/threadHandoff";
import { closeThreadWorkspaceDialog, threadWorkspaceDialogAtom } from "../state/threadWorkspace";
import { finishCustomSnooze, useCustomSnoozeRequest } from "./customSnoozeDialogStore";
import { useSpaceFormStore } from "./new-design/spaces/spaceFormStore";
import { chunkWindow, PendingWindow } from "./PendingWindow";

const LazyCustomSnoozeDialog = lazy(() =>
  import("./CustomSnoozeDialog").then((module) => ({ default: module.CustomSnoozeDialog })),
);

export function CustomSnoozeDialogHost() {
  const request = useCustomSnoozeRequest((state) => state.request);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- resolves any pending snooze request promise with null when the dialog host unmounts
  useEffect(() => () => finishCustomSnooze(null), []);
  if (!request) return null;
  return (
    <Suspense fallback={null}>
      <LazyCustomSnoozeDialog />
    </Suspense>
  );
}

const dialogs = defineChunk(() => import("./rootDialogModules"));
const AddProjectToMachineDialog = chunkWindow(
  dialogs,
  (m) => m.AddProjectToMachineDialog,
  () => closeAddProjectToMachine(),
);
const ThreadHandoffDialog = chunkWindow(
  dialogs,
  (m) => m.ThreadHandoffDialog,
  ({ onClose }) => onClose(),
);
const ThreadWorkspaceDialog = chunkWindow(
  dialogs,
  (m) => m.ThreadWorkspaceDialog,
  ({ request }) => closeThreadWorkspaceDialog(request),
);

export function AddProjectToMachineDialogHost() {
  const { request, session } = useAddProjectToMachineRequest();
  return request ? <AddProjectToMachineDialog key={session} request={request} /> : null;
}

export function ThreadHandoffDialogHost() {
  const threadRef = useAtomValue(threadHandoffDialogThreadAtom);
  if (threadRef === null) return null;
  return (
    <ThreadHandoffDialog
      key={`${threadRef.environmentId}:${threadRef.threadId}`}
      threadRef={threadRef}
      onClose={() => appAtomRegistry.set(threadHandoffDialogThreadAtom, null)}
    />
  );
}

export function ThreadWorkspaceDialogHost() {
  const request = useAtomValue(threadWorkspaceDialogAtom);
  return request === null ? null : (
    <ThreadWorkspaceDialog key={request.thread.threadId + request.mode} request={request} />
  );
}

/** Stays mounted once loaded, so the window also animates as it closes. */
export function SpaceFormDialogHost() {
  const module = useLoadedChunk(dialogs);
  const form = useSpaceFormStore((state) => state.form);
  const show = useSpaceFormStore((state) => state.show);
  if (module) return <module.SpaceFormDialog />;
  return form === null ? null : <PendingWindow load={dialogs.load} onCancel={() => show(null)} />;
}
