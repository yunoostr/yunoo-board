// @effect-diagnostics nodeBuiltinImport:off -- runs with plain node, without the repo's packages.
/**
 * Writes the shell scripts protection runs (as root, and as the bots' account) to a folder, for
 * the trials in scripts/protect-trial.
 */
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { macAsBots } from "../src/protect/macLaunch.ts";
import {
  BOT_ASIDE_SCRIPT,
  BOT_CHAT_SCRIPT,
  BOT_COMMIT_SCRIPT,
  BOT_COPY_SCRIPT,
  BOT_LAUNCH_SCRIPT,
  BOT_READ_SCRIPT,
  BOT_STOP_SCRIPT,
  BOT_WORKTREE_SCRIPT,
  BOTS_PATH,
  onMac,
  ROOT_SCRIPT,
} from "../src/protect/scripts.ts";

const out = process.argv[2];
if (out === undefined) throw new Error("Usage: node protect-scripts.ts <folder>");
NodeFS.mkdirSync(out, { recursive: true });
NodeFS.writeFileSync(NodePath.join(out, "root.sh"), ROOT_SCRIPT);
NodeFS.writeFileSync(NodePath.join(out, "launch.sh"), BOT_LAUNCH_SCRIPT);
NodeFS.writeFileSync(NodePath.join(out, "read.sh"), BOT_READ_SCRIPT);
NodeFS.writeFileSync(NodePath.join(out, "stop.sh"), BOT_STOP_SCRIPT);
NodeFS.writeFileSync(NodePath.join(out, "copy.sh"), BOT_COPY_SCRIPT);
NodeFS.writeFileSync(NodePath.join(out, "chat.sh"), BOT_CHAT_SCRIPT);
NodeFS.writeFileSync(NodePath.join(out, "aside.sh"), BOT_ASIDE_SCRIPT);
NodeFS.writeFileSync(NodePath.join(out, "worktree.sh"), BOT_WORKTREE_SCRIPT);
NodeFS.writeFileSync(NodePath.join(out, "commit.sh"), BOT_COMMIT_SCRIPT);
if (onMac) {
  const { command, args } = macAsBots(BOTS_PATH, { input: true });
  NodeFS.writeFileSync(NodePath.join(out, "as-bots.json"), JSON.stringify([command, ...args]));
}
