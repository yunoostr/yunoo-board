# Install Yunoo

Yunoo runs coding agents on your computer (or server) and lets you control them from the desktop app or web app. Install Yunoo on the machine where your agents will run first.

## Requirements

You need at least one installed, authenticated coding agent (provider) before starting a thread. You can launch Yunoo first and set up providers from the [Welcome page](./welcome-page.md) or **Settings → Providers**.

## Command line

Each [release](https://github.com/yunoostr/yunoo-board/releases/latest) carries the `yunoo` command as an archive named `yunoo-<version>-<system>-<arch>` (`darwin-arm64`, `linux-x64`, `linux-arm64`, `win32-x64`, `win32-arm64`). Install the `yunoo` command to `~/.local/bin`:

```bash
# macOS / Linux
curl -fsSL https://code.yunoo.dev/install.sh | sh
```

```powershell
# Windows (PowerShell)
irm https://code.yunoo.dev/install.ps1 | iex
```

The scripts install the latest published release. To set up a server from scratch, follow [Install Yunoo on a VPS](./vps.md). On Linux, when a terminal is attached, `install.sh` ends by asking whether to set up Yunoo on this server now; answer yes to run `yunoo up`. Set `YUNOO_NO_SETUP=1` to skip the question. You can also unpack an archive from a release yourself.

| Task                          | Command                                                                    |
| ----------------------------- | -------------------------------------------------------------------------- |
| Start server and open web app | `yunoo` (or `yunoo ./my-project`)                                          |
| Start server without browser  | `yunoo serve`                                                              |
| Set up remote access          | `yunoo up` ([Remote access](./remote-access.md))                           |
| Run in the background         | `yunoo service install` ([Background service](./background-service.md))    |
| Update                        | `yunoo update` ([Updating](./updating.md#update-the-yunoo-command))        |
| Reclaim database space        | `yunoo doctor` ([Details](./background-service.md#reclaim-database-space)) |
| Uninstall                     | `yunoo uninstall`                                                          |

If `yunoo` reports a server is already running, connect with `yunoo pair` or pass a separate `--base-dir`. Run `yunoo --help` for all commands.

### Intel Macs

There is no standalone `yunoo` binary for Intel Macs, so use the desktop app, or build a server from source with `vp` ([development runbook](https://github.com/yunoostr/yunoo-board/blob/main/docs/operations/00_development.md#first-checkout)):

```bash
git clone https://github.com/yunoostr/yunoo-board
cd yunoo-board && vp i && vp run build:desktop
node apps/server/dist/bin.mjs
```

## Desktop app

Download the file for your system from the [latest release](https://github.com/yunoostr/yunoo-board/releases/latest):

| System             | File                                                   |
| ------------------ | ------------------------------------------------------ |
| Mac, Apple Silicon | `yunoo-<version>-arm64.dmg`                            |
| Mac, Intel         | `yunoo-<version>-x64.dmg`                              |
| Windows            | `yunoo-<version>-x64.exe` (or `arm64.exe` on Arm PCs)  |
| Linux              | `yunoo-x86_64.AppImage` or `yunoo-<version>-amd64.deb` |

### Windows

The installer is not signed yet, so SmartScreen shows "Windows protected your PC" on first launch. Click **More info**, then **Run anyway**.

### Linux

Make the AppImage executable and run it, or install the `.deb`:

```bash
chmod +x yunoo-x86_64.AppImage
sudo apt install ./yunoo-<version>-amd64.deb
```

The AppImage updates itself in place when you can write to it and to its folder, so keep it somewhere like `~/Applications`. The `.deb`, and an AppImage it cannot replace (a read-only folder, or a different disk than `~/.cache`), show a notice with a link to the new file instead; install the new `.deb` with `sudo apt install ./yunoo-<version>-amd64.deb`. A copy extracted by hand does not update.

### Verify a download

Download `SHA256SUMS` from the same release, then from the folder holding your file:

```bash
# Linux
sha256sum -c SHA256SUMS --ignore-missing

# Mac
shasum -a 256 -c SHA256SUMS --ignore-missing
```

From v0.10.3 on, `gh attestation verify <file> --repo yunoostr/yunoo-board` ([GitHub CLI](https://cli.github.com)) also checks that Yunoo's release workflow produced the file.

### Updates

The desktop app updates itself ([Updating Yunoo](./updating.md#update-the-desktop-app)). v0.2.0 cannot: install the next version by hand once.

### The `yunoo` command

The desktop app bundles `yunoo` and sets it up on first launch (manage anytime under **Settings → About → Yunoo command**); it updates with the app. Use **Add to PATH** if needed, then open a new terminal.

- **Open a folder in the running desktop app**: Run `yunoo app` (or `yunoo app ../my-project`) from a terminal, or drag folders from your file manager onto the desktop sidebar.

### Windows Subsystem for Linux

Select a WSL distro in **Settings → Sharing & access** to run agents and projects inside WSL (install provider CLIs inside that distro). Yunoo manages its own server runtime inside WSL automatically.

## Providers

Open **Settings → Providers** (web or desktop), select the environment, and enable the providers you use. Installation and sign-in always happen on the **environment's machine**.

| Provider         | Install and authenticate                                                                                                                | Guide                                     |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| **Codex**        | **Set up** on the Welcome page installs [Codex CLI](https://developers.openai.com/codex/cli) and signs in, or run `codex login`.        | [Codex](./providers-codex.md)             |
| **Claude**       | **Set up** on the Welcome page installs [Claude Code](https://claude.com/product/claude-code) and signs in, or run `claude auth login`. | [Claude](./providers-claude.md)           |
| **Grok Build**   | Enable Grok Build and sign in in Settings, or set `CURSOR_API_KEY`.                                                                     | [Grok Build](./providers-grok.md)         |
| **Antigravity**  | **Set up** on the Welcome page installs Google's CLI (or the managed runtime) and signs in with Google.                                 | [Antigravity](./providers-antigravity.md) |
| **OpenCode**     | Install [OpenCode](https://opencode.ai) and run `opencode auth login`.                                                                  | [OpenCode](./providers-opencode.md)       |
| **Kiro**         | Install [Kiro CLI](https://kiro.dev/docs/cli/) and run `kiro-cli login`.                                                                | [Kiro](./providers-kiro.md)               |
| **OhMyPi**       | Install [OhMyPi](./providers-omp.md) and run `omp login`.                                                                               | [OhMyPi](./providers-omp.md)              |
| **Pi**           | Install [Pi](./providers-pi.md) (Node.js 22.19+) and run `pi` → `/login`.                                                               | [Pi](./providers-pi.md)                   |
| **Muse Code**    | Install [Muse Code](https://dev.meta.ai/docs/muse-code) and run `muse login`.                                                           | [Muse Code](./providers-muse.md)          |
| **fx**           | Install [fx](https://fx.sh) and run `fx login`.                                                                                         | [fx](./providers-fx.md)                   |
| **ACP Registry** | Add GitHub Copilot and other agents in **Settings → Providers → Add provider → Show more**.                                             | [ACP](./providers-acp.md)                 |

- **Binary path**: If a CLI isn't on the server's `PATH` (common with version managers), set **Binary path** in the provider's settings.
- **Updates**: Click **Update now** on outdated provider cards (supports Homebrew, mise `latest`, npm/pnpm/Yarn/Bun/Volta/Vite+, or the CLI's own updater; update Nix, Chocolatey, or pinned mise installs manually).
- **Multiple instances**: Add extra provider instances for separate accounts, API keys, or custom endpoints (mark secret env vars as sensitive).

### Provider check timeouts

If a working CLI times out during Yunoo's readiness check, increase its probe deadline (in milliseconds) in the server's environment (or systemd override / `service.env`) and restart:

```bash
YUNOO_CODEX_PROBE_TIMEOUT_MS=60000 YUNOO_CLAUDE_PROBE_TIMEOUT_MS=60000 yunoo serve
```

| Provider     | Environment variable                  |
| ------------ | ------------------------------------- |
| Codex        | `YUNOO_CODEX_PROBE_TIMEOUT_MS`        |
| Claude       | `YUNOO_CLAUDE_PROBE_TIMEOUT_MS`       |
| Grok Build   | `YUNOO_CURSOR_PROBE_TIMEOUT_MS`       |
| Antigravity  | `YUNOO_ANTIGRAVITY_PROBE_TIMEOUT_MS`  |
| Kiro         | `YUNOO_KIRO_PROBE_TIMEOUT_MS`         |
| fx           | `YUNOO_FX_PROBE_TIMEOUT_MS`           |
| OhMyPi       | `YUNOO_OMP_PROBE_TIMEOUT_MS`          |
| Pi           | `YUNOO_PI_PROBE_TIMEOUT_MS`           |
| Muse Code    | `YUNOO_MUSE_PROBE_TIMEOUT_MS`         |
| OpenCode     | `YUNOO_OPENCODE_PROBE_TIMEOUT_MS`     |
| ACP Registry | `YUNOO_ACP_REGISTRY_PROBE_TIMEOUT_MS` |

## Next steps

- [User guide index](./README.md): overview of how Yunoo works.
- [Working with threads](./thread-sidebar.md): start tasks and organize parallel work.
- [Permission modes](./permission-modes.md): control when agents ask before acting.
- [Remote access](./remote-access.md): connect from another device.
- [Updating Yunoo](./updating.md): keep apps, servers, and providers up to date.
