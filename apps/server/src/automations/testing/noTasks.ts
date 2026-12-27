import * as Effect from "effect/Effect";

import { AutomationTasks } from "../AutomationTasks.ts";

/** For automations made of no scheduled task: nothing asks for one. */
export const noTasks = AutomationTasks.of({
  threadFor: () => Effect.die("No scheduled task here."),
  send: () => Effect.die("No scheduled task here."),
});
