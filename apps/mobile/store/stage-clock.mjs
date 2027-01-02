// Loaded into the staged servers (NODE_OPTIONS --import): they read the time stage.mjs sets, so the
// demo messages are spread over a morning, and they never find the machine that runs them busy.
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";

const FILE = process.env.STAGE_CLOCK_FILE;
const RealDate = globalThis.Date;
let offset = 0;
let readAt = -Infinity;

const now = () => {
  if (FILE && performance.now() - readAt > 50) {
    readAt = performance.now();
    try {
      offset = Number(NodeFS.readFileSync(FILE, "utf8")) || 0;
    } catch {}
  }
  return RealDate.now() + offset;
};

globalThis.Date = new Proxy(RealDate, {
  construct: (target, args, newTarget) =>
    Reflect.construct(target, args.length === 0 ? [now()] : args, newTarget),
  get: (target, key) => (key === "now" ? now : Reflect.get(target, key)),
});

// The module itself, not its frozen namespace; named imports then follow it.
NodeOS.default.loadavg = () => [0, 0, 0];
NodeModule.syncBuiltinESMExports();
