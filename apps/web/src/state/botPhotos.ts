import { type Bot, BotId, EnvironmentId } from "@yunoo/contracts";
import { Atom, type AtomRegistry } from "effect/reactivity";

import { projectFaviconCache } from "../assets/projectFaviconCache";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { botEnvironment } from "./bots";
import { environmentSummaries } from "./presentation";
import { environmentQueryDataAtom } from "./query";

interface DrawnBot {
  readonly environmentId: EnvironmentId;
  readonly botId: BotId;
}

const NO_BOTS: ReadonlyArray<Bot> = [];

/** The bots that show a drawn character. */
const drawnBotsAtom = Atom.make((get): ReadonlyArray<DrawnBot> =>
  get(environmentSummaries.connectedEnvironmentIdsAtom).flatMap((environmentId) => {
    const list = botEnvironment.list({ environmentId, input: {} });
    return (get(environmentQueryDataAtom(list)) ?? NO_BOTS)
      .filter((bot) => bot.picture.kind !== "image")
      .map((bot) => ({ environmentId, botId: bot.id }));
  }),
).pipe(
  Atom.withEquality<ReadonlyArray<DrawnBot>>((a, b) => JSON.stringify(a) === JSON.stringify(b)),
  Atom.withLabel("web-drawn-bots"),
);

/** Drops the photo this device kept of a bot once the bot shows a drawn character instead. */
export function startBotPhotoCleanup(
  registry: AtomRegistry.AtomRegistry = appAtomRegistry,
): () => void {
  return registry.subscribe(
    drawnBotsAtom,
    (bots) => {
      for (const bot of bots) projectFaviconCache.forgetBotPhoto(bot);
    },
    { immediate: true },
  );
}
