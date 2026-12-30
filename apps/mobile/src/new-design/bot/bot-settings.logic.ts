import {
  formatModelSelectionEffort,
  REASONING_EFFORT_OPTION_IDS,
} from "@yunoo/client-runtime/state/thread-execution";
import type { BotDetails, ServerProvider } from "@yunoo/contracts";
import { formatModelSlugName } from "@yunoo/shared/model";

/** The model and effort of a bot, as its threads say them; null when it follows the default. */
export function botModelText(
  bot: Pick<BotDetails, "model" | "effort">,
  providers: ReadonlyArray<Pick<ServerProvider, "instanceId" | "models">>,
): string | null {
  if (bot.model === null) return null;
  const { instanceId, model } = bot.model;
  const { effort } = bot;
  // The providers do not name this option alike; the model reads the one it knows.
  const options =
    effort === null ? [] : REASONING_EFFORT_OPTION_IDS.map((id) => ({ id, value: effort }));
  const effortText = formatModelSelectionEffort(
    { instanceId, model, options },
    providers.find((provider) => provider.instanceId === instanceId)?.models,
  );
  return [formatModelSlugName(model), effortText].filter((part) => part !== null).join(", ");
}

/** The last part of a path, whichever system wrote it. */
export const folderName = (path: string): string =>
  path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
