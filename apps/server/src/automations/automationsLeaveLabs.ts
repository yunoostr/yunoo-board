import { isManagedSettingPath } from "@yunoo/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as ServerSettings from "../serverSettings.ts";
import * as Automations from "./Automations.ts";

/**
 * Automations were a Labs setting, off unless someone turned it on, and no screen turns it off any
 * more. As the server starts, it goes on where that starts nothing: no automation is on and no run
 * is unfinished. Anywhere else it stays off until a person says so on the Automations page, and so
 * it does where an organization keeps it off or the settings file cannot be read.
 */
export const automationsLeaveLabs = Effect.gen(function* () {
  const settings = yield* ServerSettings.ServerSettingsService;
  const automations = yield* Automations.Automations;
  // An unreadable file reads as off, and must not be written over.
  if (Option.isSome(yield* ServerSettings.readServerSettingsFileFailure)) return;
  if ((yield* settings.getSettings).automationsEnabled) return;
  if (isManagedSettingPath(settings.managedPolicy, "automationsEnabled")) return;
  const { active, pausedRuns, unfinishedRuns } = yield* automations.held;
  if (active.length > 0 || unfinishedRuns > 0 || pausedRuns > 0) return;
  yield* settings.updateSettings({ automationsEnabled: true });
}).pipe(
  Effect.catch((cause) =>
    Effect.logWarning("Automations stay off: whether any waits could not be told", { cause }),
  ),
  Effect.withSpan("automationsLeaveLabs"),
);
