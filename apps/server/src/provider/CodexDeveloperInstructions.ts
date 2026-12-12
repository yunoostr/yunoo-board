import type { V2TurnStartParams__AdditionalContextEntry } from "@yunoo/effect-codex-app-server/schema";
import { buildRuntimeInstructions } from "@yunoo/provider-core/server/runtimeInstructions";

import {
  YUNOO_BROWSER_TOOL_INSTRUCTIONS,
  YUNOO_DEVICE_TOOL_INSTRUCTIONS,
  yunooOrchestrationSections,
} from "@yunoo/provider-core/server/orchestrationInstructions";

/** Codex silently truncates additionalContext values over 1,000 tokens, counted as UTF-8 bytes / 4. */
export const CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES = 4_000;

export interface YunooToolAvailability {
  readonly browser: boolean;
  readonly device: boolean;
  readonly nativeSubagents?: boolean;
}

const normalizeAvailability = (
  availability: boolean | YunooToolAvailability,
): YunooToolAvailability =>
  typeof availability === "boolean" ? { browser: availability, device: false } : availability;

/** Instructions for unavailable tools would steer the model away from its remaining automation. */
const toolInstructions = (tools: YunooToolAvailability): string =>
  [
    tools.browser ? YUNOO_BROWSER_TOOL_INSTRUCTIONS : "",
    tools.device ? YUNOO_DEVICE_TOOL_INSTRUCTIONS : "",
  ]
    .filter(Boolean)
    .join("\n\n");

export interface CodexRuntimeInfo {
  readonly model: string;
  readonly modelName?: string | undefined;
  readonly reasoningEffort?: string | undefined;
}

/** Keep this outside collaboration mode; model-catalog mode text overrides client developer_instructions. */
export function buildCodexAdditionalContext(
  runtime: CodexRuntimeInfo,
  toolsAvailable: boolean | YunooToolAvailability = true,
): Record<string, V2TurnStartParams__AdditionalContextEntry> {
  const availability = normalizeAvailability(toolsAvailable);
  const tools = toolInstructions(availability);
  // Split values to fit per-entry caps; number keys because Codex emits them in key order.
  return {
    ...Object.fromEntries(
      yunooOrchestrationSections(availability.nativeSubagents).map((section, index) => [
        `yunoo_orchestration_${String(index + 1).padStart(2, "0")}`,
        { kind: "application" as const, value: section },
      ]),
    ),
    yunoo_runtime: {
      kind: "application",
      value: buildRuntimeInstructions({ harness: "Codex", ...runtime }),
    },
    ...(tools ? { yunoo_tools: { kind: "application", value: tools } } : {}),
  };
}

/** The bot's prompt is capped well under this; the limit only guards against a runaway one. */
const CODEX_BOT_CONTEXT_MAX_ENTRIES = 8;

/** A bot's instructions as numbered entries, each under Codex's per-entry cap. */
export function buildCodexBotContext(
  botInstructions: string | undefined,
): Record<string, V2TurnStartParams__AdditionalContextEntry> {
  if (botInstructions === undefined || botInstructions === "") return {};
  const chunks: Array<string> = [];
  let chunk = "";
  let bytes = 0;
  for (const char of botInstructions) {
    const size = Buffer.byteLength(char, "utf8");
    if (bytes + size > CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES) {
      chunks.push(chunk);
      chunk = "";
      bytes = 0;
    }
    chunk += char;
    bytes += size;
  }
  chunks.push(chunk);
  return Object.fromEntries(
    chunks
      .slice(0, CODEX_BOT_CONTEXT_MAX_ENTRIES)
      .map((value, index) => [
        `yunoo_bot_${String(index + 1).padStart(2, "0")}`,
        { kind: "application" as const, value },
      ]),
  );
}
