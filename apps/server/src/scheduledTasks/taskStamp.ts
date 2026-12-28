// What tells an edit whether the task it started from is still the one that is stored.
// @effect-diagnostics-next-line nodeBuiltinImport:off -- A digest of what is stored, not random bytes.
import * as NodeCrypto from "node:crypto";

import type { ScheduledTaskRow } from "./taskRow.ts";

/** All that a save writes over. A run changes none of it but the thread it binds. */
const EDITED = [
  "title",
  "prompt",
  "enabled",
  "schedule_json",
  "project_id",
  "thread_id",
  "thread_mode",
  "bot_id",
  "workspace_strategy_json",
  "model_selection_json",
  "runtime_mode",
  "interaction_mode",
] as const satisfies ReadonlyArray<keyof ScheduledTaskRow>;

export type EditedRow = Pick<ScheduledTaskRow, (typeof EDITED)[number]>;

export const settingsStamp = (row: EditedRow): string =>
  NodeCrypto.createHash("sha256")
    .update(JSON.stringify(EDITED.map((key) => row[key])))
    .digest("hex")
    .slice(0, 32);

/** Whether an edit that started from `basedOn` may be saved over `row`. */
export const isBasedOn = (
  basedOn: string,
  row: EditedRow,
  /** The edit leaves the thread to the server: one a first run bound since is kept, not undone. */
  keepsThread: boolean,
): boolean =>
  basedOn === settingsStamp(row) ||
  (keepsThread && basedOn === settingsStamp({ ...row, thread_id: null }));
