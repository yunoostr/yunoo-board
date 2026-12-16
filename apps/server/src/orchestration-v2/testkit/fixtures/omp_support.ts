import type { ProviderReplayTranscript } from "@yunoo/contracts";

import { field } from "./shared.ts";

/** The frames of a recorded transcript in order; a relaunch of `omp acp` shows as a `relaunch` row. */
export function ompFrames(transcript: ProviderReplayTranscript) {
  return transcript.entries.map((entry) =>
    entry.type === "runtime_exit"
      ? { direction: "relaunch" as const, method: undefined, frame: undefined }
      : {
          direction: entry.type === "expect_outbound" ? ("yunoo" as const) : ("omp" as const),
          method: field(entry.frame, "method"),
          frame: entry.frame,
        },
  );
}

/** How many times omp asked yunoo for permission (`session/request_permission`). */
export function ompPermissionRequestCount(transcript: ProviderReplayTranscript) {
  return ompFrames(transcript).filter(
    (row) => row.direction === "omp" && row.method === "session/request_permission",
  ).length;
}

/** The method yunoo used to reopen omp's session after each relaunch of `omp acp` that had one. */
export function ompReopenMethods(transcript: ProviderReplayTranscript) {
  const rows = ompFrames(transcript);
  return rows.flatMap((row, index) => {
    if (row.direction !== "relaunch") return [];
    const reopen = rows
      .slice(index + 1)
      .find(
        (next) =>
          next.direction === "yunoo" &&
          (next.method === "session/new" ||
            next.method === "session/load" ||
            next.method === "session/resume"),
      );
    return reopen === undefined ? [] : [reopen.method];
  });
}
