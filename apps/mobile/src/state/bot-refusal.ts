import { BotError, EnvironmentAuthorizationError } from "@yunoo/contracts";
import * as Schema from "effect/Schema";

/** The server's own refusal: it leaves the bots as they were. A lost connection does not tell. */
export const isBotRefusal = Schema.is(Schema.Union([BotError, EnvironmentAuthorizationError]));
