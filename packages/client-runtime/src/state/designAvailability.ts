import type { ServerConfig } from "@yunoo/contracts";

export type DesignAvailability =
  /** The server has not said yet. */
  "unknown" | "unsupported" | "off" | "on";

export function designAvailability(
  config: Pick<ServerConfig, "environment" | "settings"> | null,
): DesignAvailability {
  if (config === null) return "unknown";
  if (config.environment.capabilities.design !== true) return "unsupported";
  return config.settings.designEnabled ? "on" : "off";
}
