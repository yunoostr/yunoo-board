// Runs the built Apple Speech helper on a made-up sentence spoken by macOS, live and whole.
// node apps/desktop/scripts/trial-apple-speech.mjs <path to yunoo-apple-speech>
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";
import * as NodeTimersPromises from "node:timers/promises";

const TEXT =
  "The pottery workshop opens on Monday at nine. Please bring an apron and two clean towels.";
const LAST_WORD = "towels";
const LOCALE = "en-US";
const PIECE_BYTES = 8_000 * 4;
// Four times faster than speech.
const PIECE_INTERVAL_MS = 125;

const helper = process.argv[2];
if (!helper) throw new Error("Give the path of the built helper.");
const run = (...args) => NodeChildProcess.spawnSync(helper, args, { encoding: "utf8" });

const available = run("available");
if (available.status === 3) {
  console.log("::warning::Apple Speech is not available on this Mac: built, but not tried.");
  process.exit(0);
}
if (available.status !== 0) throw new Error(`available: ${available.status} ${available.stderr}`);
const prepared = run("prepare", LOCALE);
if (prepared.status !== 0) throw new Error(`prepare: ${prepared.status} ${prepared.stderr}`);

const folder = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "apple-speech-trial-"));
try {
  const file = NodePath.join(folder, "speech.wav");
  NodeChildProcess.execFileSync("say", [
    "-o",
    file,
    "--file-format=WAVE",
    "--data-format=LEF32@16000",
    TEXT,
  ]);
  const wav = NodeFS.readFileSync(file);
  let offset = 12;
  while (wav.toString("ascii", offset, offset + 4) !== "data")
    offset += 8 + wav.readUInt32LE(offset + 4);
  const pcm = wav.subarray(offset + 8, offset + 8 + wav.readUInt32LE(offset + 4));

  const child = NodeChildProcess.spawn(helper, ["stream", LOCALE], {
    stdio: ["pipe", "pipe", "inherit"],
  });
  const exited = new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", resolve);
  });
  const started = performance.now();
  let inputEndedAt = Infinity;
  let updatesBeforeEnd = 0;
  let transcript;
  NodeReadline.createInterface({ input: child.stdout }).on("line", (line) => {
    const at = performance.now();
    const output = JSON.parse(line);
    console.log(`${((at - started) / 1000).toFixed(2)} s`, line);
    if ("value" in output) transcript = output.value;
    else if (at < inputEndedAt) updatesBeforeEnd += 1;
  });
  for (let start = 0; start < pcm.length; start += PIECE_BYTES) {
    child.stdin.write(pcm.subarray(start, start + PIECE_BYTES));
    await NodeTimersPromises.setTimeout(PIECE_INTERVAL_MS);
  }
  // Closes on the last word, without a silence after it.
  inputEndedAt = performance.now();
  child.stdin.end();
  const exitCode = await exited;
  console.log(
    `${(pcm.length / 64_000).toFixed(1)} s of speech, ${updatesBeforeEnd} updates before its end, last words ${Math.round(performance.now() - inputEndedAt)} ms after it`,
  );

  const whole = run("transcribe", LOCALE, file);
  console.log("Whole recording:", whole.status, whole.stdout, whole.stderr);
  if (exitCode !== 0) throw new Error(`stream exited with ${exitCode}`);
  if (updatesBeforeEnd === 0) throw new Error("No text came while speaking.");
  if (!transcript?.toLowerCase().includes(LAST_WORD)) throw new Error("The last word is missing.");
} finally {
  NodeFS.rmSync(folder, { recursive: true, force: true });
}
