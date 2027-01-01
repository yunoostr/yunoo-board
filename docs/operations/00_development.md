# Development

## First checkout

Install [Vite+](https://viteplus.dev/guide/) (`vp` provides the pinned Node version from `package.json`):

```sh
curl -fsSL https://vite.plus | bash
# Windows PowerShell: irm https://vite.plus/ps1 | iex
```

On Windows, clone with long paths enabled so `.repos/` checks out cleanly:

```powershell
git clone -c core.longpaths=true https://github.com/yunoostr/yunoo-board.git
```

From the repository root:

```sh
vp i
vp run dev
```

Open the pairing URL printed by the dev runner (the bare origin does not authenticate a new browser). Prefer a container? See [Dev container](./01_devcontainer.md).

## Running dev servers

- `vp run dev` (server + web), `vp run dev:desktop` (Electron), `vp run dev:server`, `vp run dev:web`. See [apps/mobile/README.md](../../apps/mobile/README.md) for mobile.
- To hot reload a trusted worktree in the desktop app you already have open, run `vp run dev:web` in that worktree and paste its **Local** URL into **View → Use Custom Frontend…**. This starts only Vite. The checkout needs the desktop frontend plugin in its Vite config and a compatible desktop bridge and server API. See [custom frontends](../user/custom-frontends.md) for LAN and Tailscale setup, verification and recovery.
- Pass flags directly after the task name (e.g. `vp run dev --home-dir /tmp/yunoo-dev`, `--browser`).
- **State and ports:** Linked worktrees default to `<worktree>/.yunoo/userdata` (outranking `YUNOO_HOME`) and seed on first start from a read-only snapshot of `~/.yunoo/userdata/statev2.sqlite` when it is at most 500 MiB (`--no-seed` or `YUNOO_DEV_SEED=0` skips; `vp run migrate-dev-db` refreshes manually). Plain clones and the main checkout default to `~/.yunoo/dev`. Never point a dev server at `~/.yunoo/userdata`. Read actual ports from `[dev-runner]` output (`YUNOO_PORT_OFFSET` / `YUNOO_DEV_INSTANCE` override).
- **Resource monitor:** First start builds `native/resource-monitor` via Cargo when missing; without Rust, dev starts without process telemetry.
- **Sharing:** `vp run dev --share` exposes the web port over Tailscale and prints a pairing URL. Add `--built` to serve `apps/web/dist` via `vp build --watch` (no HMR, faster over slow links). Never set `VITE_HTTP_URL` or `VITE_WS_URL` in dev—Vite proxies `/api` and `/ws` single-origin.
- **Startup profiling:** `vp run profile:startup` captures the first 20 s of Node processes under `.yunoo/startup-profiles/<timestamp>`.

### Replay provider

`vp run dev` registers `Replay (dev)` ([dev-replay-agent.ts](../../apps/server/scripts/dev-replay-agent.ts)), a local ACP agent that streams recorded transcripts without calling a paid model. Add scenarios under `SCENARIOS` pointing at a generic ACP fixture (`registry_transcript.ndjson`) or a file in `apps/server/scripts/dev-replay`.

### Reusable dev credential

Only use this on a hostname where you trust every service (browsers share cookies across ports on the same hostname). Generate one secret once and put it in the main checkout's gitignored `.env` (which `yunoo.json` links into worktrees):

```sh
openssl rand -hex 32
# Add to .env: YUNOO_DEV_AUTH_TOKEN=<value>
```

Restart `vp run dev --share` and open its printed pairing URL once per browser profile. Never commit or publish the token or startup URLs. Desktop and non-dev servers ignore it; see [environment auth](../internals/04_environment-auth.md#reusable-dev-credential).

## Checks

- A small PR does not run the server, web and mobile tests of dependent packages in CI; large PRs, main and the nightly run catch those.
- `vp run check:changed` — CI's fast checks for your branch (format, lint, knip, module names, i18n catalogs, affected typechecks, nearby tests, React Compiler coverage, and actionlint when a workflow changes).
- Focused iteration: `vp test run <files>`, `vp lint <files>`, `vp run --filter <pkg> typecheck`, `vp run knip:check`, `vp run lint:mobile`.
- `apps/web` uses real Chromium (`*.browser.test.{ts,tsx}`) for DOM/React tests (no jsdom) and Node for `*.test.ts`.
- Run `node -e` snippets from the owning package; `effect` does not resolve from the repo root.
- The phone's native code compiles nowhere else before an Expo build: the Mobile native workflow (`.github/workflows/mobile-native.yml`) builds both apps unsigned when it changes, and keeps pictures of the iOS launch screen and of link badges, in a message and in the field, in its `ios-captures` artifact. A push that changes nothing the iOS app is made of takes the app the pull request already compiled. No required check waits for it.
- `packages/shared` exposes subpath exports and no barrel.
- Typechecking uses `effect-tsgo tsrs --noEmit` (`@effect/tsgo`), not `typescript` (except `apps/marketing` for Astro). On Windows, open the workspace through WSL for VS Code's `.vscode/tsdk/tsgo`.

## Agent rules for CI runs

Every push and run notifies the account that triggered it, so keep CI quiet.

- Open the PR as a draft. CI does not run on a draft. Mark it ready when `vp run check:changed` passes locally and the batch of changes is complete. Run it again only after a large change or a merge with conflicts; for a small fix, test and typecheck what it touches.
- Push once per batch of fixes, not once per attempt. Update the branch only when GitHub reports a conflict or you are asked to (the person merging updates it first).
- Prove things locally first: tests, `actionlint`, `scripts/vps-sim/vps.sh up --base ubuntu|debian`, a fake `gh` on `PATH`.
- Prove a failure with a green test that expects it (like `scripts/rehearse-desktop-update.ts --expect-refusal`), not an `exit 1` step.
- Start a GitHub run only for what needs a GitHub runner (signing, Windows, arm64). Never start a run that is meant to be red. Do not re-run a red run until the cause is fixed and proven locally. Never re-run a run created while the PR was a draft.
- For a release, use "Re-run failed jobs", never "Re-run all jobs".

## Agent rules for dev servers and test data

- Start dev servers, Metro and builds from your own shell so they exit with your session. Do not detach them with `systemd-run`, `nohup`, `setsid` or `tmux` unless asked, and stop background tasks with your harness's own stop (`vp` does not forward SIGTERM to child Vite and server processes).
- With `vp run dev --share`, wait for `pairingUrl:` and hand the full URL to the user. Do not wire `tailscale serve` by hand, open the URL yourself or consume the user's one-time pairing link. `node apps/server/src/bin.ts pair` mints another.
- Test data: copy in, never symlink. `vp run migrate-dev-db` makes and refreshes `statev2.sqlite`; never copy that file by hand, or your server also runs the owner's scheduled tasks and bots. Bring `secrets` and `settings.json` only if the flow under test needs them.
- Put extra `git worktree add` checkouts next to the current worktree, not in `/tmp`, and remove them when done.
- Kill a port owner only after confirming `/proc/<pid>/cwd` is your worktree.

## Workspaces

[`orca.yaml`](../../orca.yaml) gives each Orca workspace (a linked worktree) two hooks. Orca reads the file from the main checkout and runs each hook with bash, from the workspace, with `ORCA_ROOT_PATH` (main checkout), `ORCA_WORKTREE_PATH` (workspace) and `ORCA_WORKSPACE_NAME` set. The hooks run the main checkout's copy of the scripts, `$ORCA_ROOT_PATH/scripts/workspace/*.sh`, so a workspace branched before the scripts existed is still set up and archived, and the scripts find the workspace through `ORCA_WORKTREE_PATH`.

- **Setup** ([`scripts/workspace/setup.sh`](../../scripts/workspace/setup.sh)) runs in a terminal tab after Orca creates a workspace, when the repo's setup policy allows it (`orca worktree create --setup run` forces it). It runs `scripts/setup-worktree.ts` (`vp i --frozen-lockfile` against the shared pnpm store, the `.yunoo/setup-*` markers, the `.env` link), then copies the main checkout's other `.env*` files that git ignores and the workspace lacks. Typecheck and tests need nothing else. A rerun skips the install while `.yunoo/setup-done` is newer than `pnpm-lock.yaml`, and still restores the `.env` link.
- **Archive** ([`scripts/workspace/archive.sh`](../../scripts/workspace/archive.sh)) runs before Orca removes a workspace. The app runs it; the CLI only with `orca worktree rm --run-hooks`. Orca stops it after 120 s, and a failed archive blocks the removal unless `--allow-failed-archive-hook` is passed. It refuses to run on the main checkout. It is destructive by design:
  - It stops **every** process whose working directory is in the workspace, by PID: Metro, dev servers, an emulator started there, and the shells of the workspace's terminal tabs. Only the processes that called it, and the rest of its own pipeline (`| tee`), are spared.
  - It deletes **everything git ignores** in the workspace: `node_modules`, `dist`, caches, prebuilt `ios/` and `android/`, `.expo`, ignored nested repositories, ignored local files such as notes or `.claude/settings.local.json`, and `.env` files, edited or not. Tracked files and untracked files that git does not ignore stay. Because deleting `node_modules` can take over 120 s, the ignored entries are renamed into `../.<workspace>.archived.XXXXXX` and deleted in the background; a folder left there by a cut run goes on the next archive.
  - It removes the compose projects that have a container running from the workspace, when all their containers do (containers, networks, volumes; never images), the simulators and AVD named as below, and the Xcode build folders whose `info.plist` points into the workspace: default DerivedData and the `yunoo-native-client-*` folders of `mobile:install` in `$TMPDIR`.
  - It prints a `Left:` line for anything it cannot tie to the workspace, and the space freed.

Run either by hand from the workspace: `scripts/workspace/setup.sh`, `scripts/workspace/archive.sh`. Start with `scripts/workspace/archive.sh --dry-run`, which lists what would go and changes nothing, and archive only a workspace you are about to delete.

Name what you create for one workspace after its folder name (`basename` of the workspace path; setup prints the names):

| Resource        | Name                                                                                                     |
| --------------- | -------------------------------------------------------------------------------------------------------- |
| iOS simulator   | `yunoo-ws-<workspace>` or `yunoo-ws-<workspace> <model>`, e.g. `yunoo-ws-yb-377-workspace iPhone 17 Pro` |
| Android AVD     | `yunoo-ws-<workspace>`, keeping only `A-Z a-z 0-9 . _ -`                                                 |
| Compose project | Any name, started from the workspace, so its containers record it as their working directory             |

The shared `yunoo-mobile` AVD and other simulators are never removed, nor a compose project with a container elsewhere, Docker images, `~/.gradle`, the pnpm store or Metro's `$TMPDIR/metro-cache`, which every workspace shares.

## Before calling frontend work done

Most defects here are a change that works on the tested path and is missing elsewhere. Check each entry and say which applied:

- **Entry points:** chat view, settings, command palette, keybindings.
- **Clients:** web, desktop (Electron shell and IPC), `apps/mobile` and `apps/mobile-nitro`. Shared logic lives in `packages/client-runtime`.
- **Providers:** every adapter needs a decision, even "not supported here".
- **Agents:** a capability a user triggers should be a service method reachable by MCP tools and scheduled tasks, not inline handler code.
- **Contracts:** wire changes live in `packages/contracts`.
- **Reverse states:** every way in has a way out and a way to see it (snooze and unsnooze, close and reopen).
- **Connection modes:** local and remote (LAN, Tailscale), multi-device, multi-environment.
- **Languages:** translations in `apps/{web,mobile}/src/i18n/translations` and `apps/marketing/src/i18n`.
- **Docs:** does the change make existing guidance inaccurate?
- **Real client pass:** use `test-yunoo-app` (web) or `test-yunoo-mobile` (mobile), with the free `Replay (dev)` provider unless the change needs a real one. Subagents do not launch dev servers. On mobile, run `vp run mobile:install <ios|android> [device-id]` before Metro.

## Desktop artifacts

Unsigned local builds write to `release/`:

```sh
vp run dist:desktop:dmg
vp run dist:desktop:linux
vp run dist:desktop:win
# Linux ARM64: vp run dist:desktop:artifact --platform linux --target AppImage --arch arm64
```

Run `vp run dist:desktop:artifact --help` for `--arch`, `--signed`, and `--keep-stage`.

### Linux AppImage prerequisites

Build on Linux (the browser-secret helper links against `libsecret`). Install Rust stable (`rustup`), C/C++ build tools, `libsecret` dev headers, `pkg-config`, ImageMagick, and Electron runtime libs (`gtk3`, `nss`, `alsa`, `gbm`):

```sh
# Ubuntu 24.04 / Debian 13 (on 22.04/Debian 12 use libgtk-3-0 and libasound2)
sudo apt-get install build-essential libsecret-1-dev pkg-config imagemagick libgtk-3-0t64 libnss3 libasound2t64 libgbm1

# Fedora
sudo dnf install gcc gcc-c++ make libsecret-devel pkgconf-pkg-config ImageMagick gtk3 nss alsa-lib mesa-libgbm

# Arch
sudo pacman -S base-devel libsecret pkgconf imagemagick gtk3 nss alsa-lib mesa
```

### macOS DMG prerequisites

Install Xcode Command Line Tools (`xcode-select --install`) and Rust. For cross-arch/universal builds:

```sh
rustup target add aarch64-apple-darwin x86_64-apple-darwin
```

### Windows installer prerequisites

Install Rust, Python 3, and Visual Studio Build Tools (**Desktop development with C++**, Windows SDK, MSVC build tools, Spectre-mitigated libraries), then add the Rust target:

```powershell
rustup target add x86_64-pc-windows-msvc   # or aarch64-pc-windows-msvc
```

WSL support also requires passing the Linux CLI archive via `--wsl-runtime`; see [release runbook](./03_release.md#windows-payload-topology). For signing and macOS passkeys, see [release](./03_release.md).

### Testing desktop updates against a local feed

The updater runs only in a packaged app that has `resources/app-update.yml`; in `vp run dev` its state stays `disabled`. To exercise it without a GitHub release, serve a feed from `release-mock/` (gitignored) and point a packaged build at it:

```sh
YUNOO_DESKTOP_LOCAL_UPDATE_FEED=1 vp run dist:desktop:dmg:arm64   # release/: the .zip, its .blockmap and latest-mac.yml
mkdir -p release-mock && cp release/*.zip release/*.blockmap release/latest-mac.yml release-mock/
# To offer an update, raise `version:` in release-mock/latest-mac.yml above the build's version.
YUNOO_DESKTOP_MOCK_UPDATE_SERVER_PORT=3999 vp run start:mock-update-server
ditto -x -k release/yunoo-*-arm64.zip /tmp/yunoo-update-test
HOME=/tmp/yunoo-update-test/home YUNOO_DESKTOP_MOCK_UPDATE_SERVER_PORT=3999 \
  /tmp/yunoo-update-test/Yunoo.app/Contents/MacOS/Yunoo --use-mock-keychain
```

`YUNOO_DESKTOP_MOCK_UPDATE_SERVER_PORT` makes the app read `http://localhost:<port>` instead of GitHub. It applies only to a build made with `YUNOO_DESKTOP_LOCAL_UPDATE_FEED=1`, which sets a build-time define in `apps/desktop/vite.config.ts`; `release.yml` never sets it, so release builds ignore the port. Such a build also opens Chromium's DevTools on `YUNOO_DESKTOP_REMOTE_DEBUGGING_PORT`, which the update rehearsal ([release runbook](03_release.md#update-rehearsal)) uses to drive the app before and after the update relaunches it. The scratch `HOME` keeps the run away from your real state, and `--use-mock-keychain` avoids a Keychain prompt. The first check runs 30 seconds after launch; the `desktop-updater` lines in the app's output show each step. An unsigned build accepts only an update whose bundle is identical to its own, so the same zip under a higher version works. On macOS the updater stays `disabled` when the app is not signed with a Developer ID (`unsigned`, skipped while the mock feed port is set), runs from the mounted disk image or a translocated path (`not-in-applications`, with a Move to Applications button), or sits where the user cannot write (`read-only`). Squirrel.Mac keeps its files in `~/Library/Caches/dev.yunoo.app.ShipIt` whatever `HOME` is, and installs the update into the tested copy when it quits.

On Windows, build two versions with `YUNOO_DESKTOP_LOCAL_UPDATE_FEED=1`. Put the newer `.exe`, the `.exe.blockmap` of both versions and the newer `latest.yml` in `release-mock/`, install the older `.exe` (per user, no UAC), then start it from PowerShell with `$env:YUNOO_DESKTOP_MOCK_UPDATE_SERVER_PORT=3999; & "$env:LOCALAPPDATA\Programs\Yunoo\Yunoo.exe"`. The mock server answers single byte ranges, as GitHub does, so the app fetches only the changed blocks. The `update downloaded` line says `differential` or `full` and how many bytes came over the network. Without the older `.exe.blockmap`, the app downloads the whole installer.

### Testing an SSH environment with a dev app

A dev desktop app's version is Electron's, so it asks the server for no release by that number. It runs the `yunoo` already installed on the server (`install.sh`), whatever its version, and downloads the latest published release only when there is none. Set `YUNOO_DEV_REMOTE_YUNOO_VERSION=<version>` to pin a published version, or `YUNOO_DEV_REMOTE_YUNOO_SERVER_ENTRY_PATH` to run a source checkout on a server that has Node. A packaged app always installs its own exact version.

## Main alert

`.github/workflows/main-alert.yml` runs when CI, Release or VPS install finishes. It reads the latest finished run of each on `main` (Release: on a `v*` tag) and compares the red ones (failure, timeout, startup failure; never cancelled) with the issue "main is red". It opens the issue, mentioning the owner, comments when the set of red workflows changes, and closes it when none is red. The decision is `.github/scripts/main-alert.cjs`; `node --test .github/scripts/main-alert.test.cjs` checks it with JSON runs and a fake `gh`. It does not watch **Release mobile**, whose failures show only in its own runs ([mobile job](03_release.md#the-mobile-job)).
