<div align="center">

<h1><img src="./assets/brand/mark-128.png" alt="Yunoo" width="64" align="absmiddle" /> Yunoo</h1>

<p>A team of coding bots on your machine. Each bot has a role, they pass work to each other, and you make the calls.</p>

<img src="./assets/brand/banner.png" alt="Thomas reviews a pull request and hands the fix to Arthur, Etienne checks the migration and waits for your go, Camille is typing." width="100%" />

<p>
  <a href="./LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-38a8f5?labelColor=17181c"></a>
  <a href="https://github.com/yunoostr/yunoo-board/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/yunoostr/yunoo-board/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <img alt="macOS, Linux and Windows" src="https://img.shields.io/badge/macOS%20%7C%20Linux%20%7C%20Windows-38a8f5?labelColor=17181c">
  <img alt="Bring your own subscription" src="https://img.shields.io/badge/agents-bring%20your%20own-38a8f5?labelColor=17181c">
</p>

<p>
  <a href="#install"><strong>Install</strong></a>
  &nbsp;-&nbsp;
  <a href="#the-team">The team</a>
  &nbsp;-&nbsp;
  <a href="#the-agents-it-drives">Agents</a>
  &nbsp;-&nbsp;
  <a href="./docs/README.md">Docs</a>
  &nbsp;-&nbsp;
  <a href="https://code.yunoo.dev">Website</a>
  &nbsp;-&nbsp;
  <a href="https://github.com/yunoostr/yunoo-board/releases">Releases</a>
  &nbsp;-&nbsp;
  <a href="https://code.yunoo.dev/privacy">Privacy</a>
  &nbsp;-&nbsp;
  <a href="https://code.yunoo.dev/support">Support</a>
</p>

</div>

## What is Yunoo

Yunoo is a desktop and web app for coding agents. Instead of one chat with one agent, you build a small team: Thomas reviews, Arthur fixes, Etienne checks migrations. You give each bot a name and a role, and they work on the same project.

Yunoo does not ship its own model. It drives the agents you already have installed and signed in to (Claude Code, Codex, OpenCode and more, see [below](#the-agents-it-drives)), so your code and prompts go from your machine to your provider, and Yunoo has no server in between. A few features contact other services, such as Google for site icons and Expo for phone notifications: [Data Yunoo sends](./docs/user/telemetry.md) lists them. Yunoo does not resell tokens.

## The team

- **Names and roles.** Every bot has a name, a role, a color and a small character (glasses, headphones, hardhat, magnifier or beret). A "Team lead" template comes with skills to split an issue and hand each task to the bot whose role fits.
- **Skills.** Skills are instructions you attach to one bot, like a review checklist for the reviewer or a migration routine for the bot that runs them.
- **Mail between bots.** A bot hands work to another with a message: "PR #128 leaves the inbox badge stuck, Arthur, can you take it?" The other bot picks it up and replies.
- **Decisions in your inbox.** When a bot needs you (an approval, a question, a pull request ready to merge), it lands in your inbox. Your decision goes back to the bot and the work continues.
- **Your Mac or a VPS.** The server runs on the machine that holds your code: a laptop, a workstation or a VPS. The desktop app and any browser connect to it, locally or from another device with [remote access](./docs/user/remote-access.md).

You can also run plain threads and [subagents](./docs/user/subagents.md) without a bot, and give any thread its own Git worktree so several agents don't step on each other.

## Install

The mobile apps are not delivered yet.

### Desktop app

Download the file for your system from the [latest release](https://github.com/yunoostr/yunoo-board/releases/latest):

| System             | File                                                   |
| ------------------ | ------------------------------------------------------ |
| Mac, Apple Silicon | `yunoo-<version>-arm64.dmg`                            |
| Mac, Intel         | `yunoo-<version>-x64.dmg`                              |
| Windows            | `yunoo-<version>-x64.exe` (`arm64.exe` on Arm PCs)     |
| Linux              | `yunoo-x86_64.AppImage` or `yunoo-<version>-amd64.deb` |

The desktop app bundles the server and the `yunoo` command. [Install Yunoo](./docs/user/install.md) covers the Windows SmartScreen prompt, the Linux packages and how to verify a download with `SHA256SUMS`.

### Server or command line

On a VPS, or any machine where you want the `yunoo` command without the desktop app:

```bash
curl -fsSL https://code.yunoo.dev/install.sh | sh
```

On Windows, use `irm https://code.yunoo.dev/install.ps1 | iex` in PowerShell. Then:

```bash
yunoo serve            # start the server without opening a browser
yunoo up               # set up remote access from another device
yunoo service install  # keep it running in the background
```

Run it on a VPS: [Install Yunoo on a VPS](./docs/user/vps.md) goes from a fresh server to your first thread.

See [Remote access](./docs/user/remote-access.md), [Background service](./docs/user/background-service.md) and the [CLI reference](./docs/user/cli.md).

### From source

You need [Vite+](https://viteplus.dev) (`vp`) and at least one installed, signed-in agent.

```bash
git clone https://github.com/yunoostr/yunoo-board.git
cd yunoo-board
vp i
vp run dev
```

Open the pairing URL that `vp run dev` prints. The [development runbook](./docs/operations/00_development.md#first-checkout) has ports and test data.

## The agents it drives

Install and sign in to the agent on the machine that runs Yunoo, then enable it in **Settings → Providers**. [Install Yunoo](./docs/user/install.md#providers) has the steps for each one.

- [Claude Code](./docs/user/providers-claude.md)
- [Codex](./docs/user/providers-codex.md)
- [Grok Build](./docs/user/providers-grok.md)
- [Google Antigravity](./docs/user/providers-antigravity.md)
- [OpenCode](./docs/user/providers-opencode.md)
- [Kiro](./docs/user/providers-kiro.md)
- [OhMyPi](./docs/user/providers-omp.md)
- [Pi](./docs/user/providers-pi.md)
- [Muse Code](./docs/user/providers-muse.md)
- [fx](./docs/user/providers-fx.md)
- GitHub Copilot and other [ACP](./docs/user/providers-acp.md) agents

## Documentation

- [User guide](./docs/user/README.md) for how Yunoo works and what to expect
- [Install Yunoo](./docs/user/install.md) and the [FAQ](./docs/user/faq.md)
- [Permission modes](./docs/user/permission-modes.md) to choose when an agent asks before acting
- [Source control](./docs/user/source-control.md) for branches, diffs and pull requests
- [All docs](./docs/README.md), and the [architecture overview](./docs/internals/01_architecture.md) if you want to see how it works

Website: [code.yunoo.dev](https://code.yunoo.dev). Downloads: [releases](https://github.com/yunoostr/yunoo-board/releases).

## Contributing

Bug fixes are what we can review. New features, new providers and UI overhauls are better raised in an issue or a discussion first. [CONTRIBUTING.md](./CONTRIBUTING.md) has the details, so read it before you open a pull request. Security reports go through [SECURITY.md](./SECURITY.md).

## Credits and license

Yunoo started from [T3 Code](https://github.com/pingdotgg/t3code) (MIT) and has since diverged: the bots, their mail and the inbox are new. The original copyright stays in the [LICENSE](./LICENSE). Yunoo is an independent project, not affiliated with or endorsed by T3 Tools, Inc.

The source code is under the [MIT License](./LICENSE). The license covers source code only, not names and logos; see [TRADEMARK.md](./TRADEMARK.md).
