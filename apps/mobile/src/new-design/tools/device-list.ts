import type { DeviceServiceState, DeviceSummary, ThreadId } from "@yunoo/contracts";

export type ListedDevice = {
  readonly key: string;
  readonly device: DeviceSummary;
  readonly state: "on" | "off" | "starting";
  /**
   * What touching it does. A device can stay in the thread after it was shut down, and then has
   * to be started again; one billed by the minute is only ever shown.
   */
  readonly press: "show" | "start";
};

type ListedDeviceHost = {
  readonly id: string;
  /** Null for the environment's own machine, which its environment names. */
  readonly label: string | null;
  readonly state: "ready" | "starting" | "failed";
  readonly devices: ReadonlyArray<ListedDevice>;
};

/** The key `ThreadDevicePreview` finds a device by. */
export const devicePreviewKey = (hostId: string, deviceId: string) =>
  JSON.stringify([hostId, deviceId]);

/**
 * The devices of each machine, the ones that run first. A machine with nothing to show is left
 * out, and so are the devices billed by the minute until something else has started them.
 */
export function listDevices(
  state: DeviceServiceState,
  threadId: ThreadId,
): ReadonlyArray<ListedDeviceHost> {
  const open = new Set(
    state.sessions
      .filter((session) => session.threadId === threadId)
      .map((session) => devicePreviewKey(session.hostId, session.deviceId)),
  );
  const booting = new Set(
    (state.bootingDevices ?? []).map((device) => devicePreviewKey(device.hostId, device.id)),
  );
  return state.hosts.flatMap((host): ReadonlyArray<ListedDeviceHost> => {
    const devices = state.devices
      .filter((device) => device.hostId === host.id)
      .flatMap((device): ReadonlyArray<ListedDevice> => {
        const key = devicePreviewKey(device.hostId, device.id);
        const billed = host.kind === "eas";
        if (billed && !open.has(key)) return [];
        return [
          {
            key,
            device,
            state: booting.has(key) ? "starting" : device.booted ? "on" : "off",
            press: open.has(key) && (device.booted || billed) ? "show" : "start",
          },
        ];
      })
      // Its own array already: Hermes has no toSorted.
      .sort(
        (left, right) =>
          Number(right.state === "on") - Number(left.state === "on") ||
          left.device.name.localeCompare(right.device.name),
      );
    const status = state.hostStatuses[host.id]?.status;
    const hostState =
      status === "failed"
        ? "failed"
        : status === "starting" || status === "installing"
          ? "starting"
          : "ready";
    if (hostState === "ready" && devices.length === 0) return [];
    return [
      { id: host.id, label: host.kind === "local" ? null : host.label, state: hostState, devices },
    ];
  });
}
