import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { BotMail } from "./BotMail.ts";

/** For tests of code that needs bot mail but sends none: no thread joins a chain. */
export const layerWithoutChains = Layer.mock(BotMail)({ inheritChain: () => Effect.void });
