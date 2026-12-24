// @effect-diagnostics nodeBuiltinImport:off -- runs with plain node, without the repo's packages.
/**
 * Writes the shell scripts protection runs (as root, and as the bots' account) to a folder, for
 * the Linux trial in scripts/protect-trial.
 */
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { BOT_LAUNCH_SCRIPT, BOT_STOP_SCRIPT, ROOT_SCRIPT } from "../src/protect/scripts.ts";

const out = process.argv[2];
if (out === undefined) throw new Error("Usage: node protect-scripts.ts <folder>");
NodeFS.mkdirSync(out, { recursive: true });
NodeFS.writeFileSync(NodePath.join(out, "root.sh"), ROOT_SCRIPT);
NodeFS.writeFileSync(NodePath.join(out, "launch.sh"), BOT_LAUNCH_SCRIPT);
NodeFS.writeFileSync(NodePath.join(out, "stop.sh"), BOT_STOP_SCRIPT);
