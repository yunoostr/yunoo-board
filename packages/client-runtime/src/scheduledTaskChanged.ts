import { ScheduledTaskError } from "@yunoo/contracts";
import * as Schema from "effect/Schema";

const isScheduledTaskError = Schema.is(ScheduledTaskError);

/** Whether a save was refused because the task changed since its form was opened. */
export const isScheduledTaskChanged = (error: unknown): boolean =>
  isScheduledTaskError(error) && error.reason === "changed";
