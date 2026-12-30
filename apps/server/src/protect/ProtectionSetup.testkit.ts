import type { BotProtectionSetup } from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";

import * as ProtectionSetup from "./ProtectionSetup.ts";

export const SETUP: BotProtectionSetup = {
  turnOn: "command",
  command: "yunoo protect",
  step: null,
  failure: null,
  turnOff: { step: null, failure: null, left: null, gitHubKeysLeft: [] },
};

/** A machine where only the command turns protection on. */
export const layerTest = (members: Partial<ProtectionSetup.ProtectionSetup["Service"]> = {}) =>
  Layer.mock(ProtectionSetup.ProtectionSetup)({
    setup: Effect.succeed(SETUP),
    subscribe: PubSub.unbounded<void>().pipe(Effect.flatMap(PubSub.subscribe)),
    ...members,
  });
