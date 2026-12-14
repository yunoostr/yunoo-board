import type { DesktopBridge, DesktopUpdateState } from "@yunoo/contracts";
import { useSyncExternalStore } from "react";

type DesktopUpdatesBridge = NonNullable<DesktopBridge["updates"]>;

export function getDesktopUpdatesBridge(): DesktopUpdatesBridge | undefined {
  return typeof window === "undefined" ? undefined : window.desktopBridge?.updates;
}

let current: DesktopUpdateState | undefined;
let started = false;
const listeners = new Set<() => void>();

const publish = (next: DesktopUpdateState) => {
  current = next;
  for (const listener of listeners) listener();
};

function start(bridge: DesktopUpdatesBridge) {
  if (started) return;
  started = true;
  bridge.onState(publish);
  void bridge
    .getState()
    .then((initial) => current ?? publish(initial))
    .catch(() => {
      started = false;
    });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const bridge = getDesktopUpdatesBridge();
  if (bridge) start(bridge);
  return () => void listeners.delete(listener);
}

/** The desktop updater's state; `undefined` until it loads, and in a browser or an older desktop build. */
export function useDesktopUpdateState(): DesktopUpdateState | undefined {
  return useSyncExternalStore(
    subscribe,
    () => current,
    () => undefined,
  );
}
