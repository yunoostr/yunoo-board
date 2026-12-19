import * as NodeChildProcess from "node:child_process";
import * as NodeURL from "node:url";

interface TailscaleStatus {
  readonly BackendState?: string;
  readonly Self?: {
    readonly DNSName?: string;
    readonly Online?: boolean;
    readonly TailscaleIPs?: ReadonlyArray<string>;
  };
}

const MAC_APP_CLI = "/Applications/Tailscale.app/Contents/MacOS/Tailscale";

export function parseTailscaleHost(statusJson: string): string | null {
  let status: TailscaleStatus;
  try {
    status = JSON.parse(statusJson) as TailscaleStatus;
  } catch {
    return null;
  }
  if (status.BackendState !== "Running" || status.Self?.Online === false) return null;
  const dnsName = status.Self?.DNSName?.replace(/\.$/, "");
  return dnsName || status.Self?.TailscaleIPs?.[0] || null;
}

function runTailscale() {
  const args = ["status", "--json"];
  const result = NodeChildProcess.spawnSync("tailscale", args, { encoding: "utf8" });
  if (result.error) {
    return NodeChildProcess.spawnSync(MAC_APP_CLI, args, { encoding: "utf8" });
  }
  return result;
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function main(): void {
  const status = runTailscale();
  if (status.error) {
    fail(
      "CLI Tailscale introuvable. Installe-la (brew install tailscale, ou l'app Tailscale puis son CLI) puis réessaie.",
    );
  }
  const host = status.status === 0 ? parseTailscaleHost(status.stdout) : null;
  if (!host) fail("Tailscale n'est pas connecté sur ce Mac. Lance Tailscale puis réessaie.");

  const expo = NodeChildProcess.spawn("expo", ["start", "--dev-client", "--scheme", "yunoo-dev"], {
    stdio: "inherit",
    env: { ...process.env, APP_VARIANT: "development", REACT_NATIVE_PACKAGER_HOSTNAME: host },
  });
  expo.on("error", () =>
    fail("expo introuvable. Lance le script avec vp run dev:client:tailscale."),
  );
  expo.on("exit", (code) => process.exit(code ?? 1));
}

if (import.meta.url === NodeURL.pathToFileURL(process.argv[1] ?? "").href) main();
