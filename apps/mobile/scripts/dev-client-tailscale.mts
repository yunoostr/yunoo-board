import * as NodeChildProcess from "node:child_process";
import * as NodeURL from "node:url";

export function parseTailscaleHost(statusJson: string): string | null {
  let dnsName: string | undefined;
  try {
    dnsName = (JSON.parse(statusJson) as { Self?: { DNSName?: string } }).Self?.DNSName;
  } catch {
    return null;
  }
  const host = dnsName?.replace(/\.$/, "");
  return host ? host : null;
}

function main(): void {
  const status = NodeChildProcess.spawnSync("tailscale", ["status", "--json"], {
    encoding: "utf8",
  });
  const host = status.status === 0 ? parseTailscaleHost(status.stdout) : null;
  if (!host) {
    console.error("Tailscale n'est pas connecté sur ce Mac. Lance Tailscale puis réessaie.");
    process.exit(1);
  }

  const expo = NodeChildProcess.spawn("expo", ["start", "--dev-client", "--scheme", "yunoo-dev"], {
    stdio: "inherit",
    env: { ...process.env, APP_VARIANT: "development", REACT_NATIVE_PACKAGER_HOSTNAME: host },
  });
  expo.on("exit", (code) => process.exit(code ?? 1));
}

if (import.meta.url === NodeURL.pathToFileURL(process.argv[1] ?? "").href) main();
