import { DesktopUpdateStateSchema } from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as DesktopUpdates from "../../updates/DesktopUpdates.ts";
import * as IpcChannels from "../channels.ts";
import { makeIpcMethod } from "../DesktopIpc.ts";

export const getUpdateState = makeIpcMethod({
  channel: IpcChannels.UPDATE_GET_STATE_CHANNEL,
  payload: Schema.Void,
  result: DesktopUpdateStateSchema,
  handler: Effect.fn("desktop.ipc.updates.getState")(function* () {
    return yield* (yield* DesktopUpdates.DesktopUpdates).getState;
  }),
});

export const checkForUpdate = makeIpcMethod({
  channel: IpcChannels.UPDATE_CHECK_CHANNEL,
  payload: Schema.Void,
  result: DesktopUpdateStateSchema,
  handler: Effect.fn("desktop.ipc.updates.check")(function* () {
    return yield* (yield* DesktopUpdates.DesktopUpdates).checkInBackground;
  }),
});

export const installUpdate = makeIpcMethod({
  channel: IpcChannels.UPDATE_INSTALL_CHANNEL,
  payload: Schema.String,
  result: Schema.Boolean,
  handler: Effect.fn("desktop.ipc.updates.install")(function* (version) {
    return yield* (yield* DesktopUpdates.DesktopUpdates).install(version);
  }),
});

export const setUpdateAutoCheck = makeIpcMethod({
  channel: IpcChannels.UPDATE_SET_AUTO_CHECK_CHANNEL,
  payload: Schema.Boolean,
  result: DesktopUpdateStateSchema,
  handler: Effect.fn("desktop.ipc.updates.setAutoCheck")(function* (enabled) {
    return yield* (yield* DesktopUpdates.DesktopUpdates).setAutoCheck(enabled);
  }),
});

export const moveToApplications = makeIpcMethod({
  channel: IpcChannels.UPDATE_MOVE_TO_APPLICATIONS_CHANNEL,
  payload: Schema.Void,
  result: Schema.Boolean,
  handler: Effect.fn("desktop.ipc.updates.moveToApplications")(function* () {
    return yield* (yield* DesktopUpdates.DesktopUpdates).moveToApplications;
  }),
});
