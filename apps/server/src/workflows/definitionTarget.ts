import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as ServerConfig from "../config.ts";

/** The names in the workflows folder that are loaded. */
export const DEFINITION_FILE = /^[A-Za-z0-9_][\w.-]*\.(ts|mts|js|mjs)$/;

/**
 * Where this server's workflow files are: the `workflows` folder of the yunoo home, or the folder
 * or the one file `YUNOO_WORKFLOWS` names in its place.
 */
export const definitionTarget = Effect.gen(function* () {
  const override = yield* Config.String("YUNOO_WORKFLOWS").pipe(Config.option);
  const { workflowsDir } = yield* ServerConfig.ServerConfig;
  return Option.getOrElse(override, () => workflowsDir);
});
