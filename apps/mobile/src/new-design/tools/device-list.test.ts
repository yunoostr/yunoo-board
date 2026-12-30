import { type DeviceServiceState, ThreadId } from "@yunoo/contracts";
import { expect, it } from "vite-plus/test";

import { listDevices } from "./device-list";

const thread = ThreadId.make("thread-1");
const host = { platforms: [], hubInstalled: true, agentDeviceInstalled: true };
const device = { platform: "ios", version: "27", physical: false } as const;

const state: DeviceServiceState = {
  hostStatus: "ready",
  hostStatuses: { local: { status: "ready" }, server: { status: "failed" } },
  hosts: [
    { ...host, id: "local", label: "This machine", kind: "local" },
    { ...host, id: "server", label: "Server", kind: "ssh" },
    { ...host, id: "idle", label: "Idle", kind: "ssh" },
    { ...host, id: "expo", label: "Expo", kind: "eas" },
  ],
  devices: [
    { ...device, hostId: "local", id: "air", name: "iPad Air", booted: false },
    { ...device, hostId: "local", id: "phone", name: "iPhone 17", booted: true },
    { ...device, hostId: "local", id: "pixel", name: "Pixel 10", booted: false },
    { ...device, hostId: "expo", id: "cloud", name: "Cloud phone", booted: false },
  ],
  sessions: [
    { threadId: thread, hostId: "local", deviceId: "phone", platform: "ios", openedAt: "" },
    {
      threadId: ThreadId.make("other"),
      hostId: "expo",
      deviceId: "cloud",
      platform: "ios",
      openedAt: "",
    },
  ],
  bootingDevices: [
    { ...device, hostId: "local", id: "pixel", name: "Pixel 10", booted: false, threadId: thread },
  ],
  onboardingCompleted: true,
  agentAccessEnabled: true,
  hubBasePath: "",
  revision: 1,
};

it("lists the devices of each machine, and never offers one that is billed", () => {
  const listed = listDevices(state, thread).map((entry) => [
    entry.label,
    entry.state,
    entry.devices.map((row) => [row.device.name, row.state, row.press]),
  ]);
  expect(listed).toEqual([
    [
      null,
      "ready",
      [
        ["iPhone 17", "on", "show"],
        ["iPad Air", "off", "start"],
        ["Pixel 10", "starting", "start"],
      ],
    ],
    ["Server", "failed", []],
  ]);
});

it("starts again a device shut down in the thread, but not one that is billed", () => {
  const sessions = [
    { threadId: thread, hostId: "local", deviceId: "air", platform: "ios", openedAt: "" },
    { threadId: thread, hostId: "expo", deviceId: "cloud", platform: "ios", openedAt: "" },
  ] as const;
  const press = listDevices({ ...state, sessions }, thread).flatMap((entry) =>
    entry.devices.map((row) => [row.device.name, row.state, row.press]),
  );
  expect(press).toContainEqual(["iPad Air", "off", "start"]);
  expect(press).toContainEqual(["Cloud phone", "off", "show"]);
});
