<a href="https://code.yunoo.dev">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/readme/banner-dark.webp">
    <img src="./assets/readme/banner-light.webp" width="100%" alt="There's a team living in your computer. A house cut open, with one bot at work in each room.">
  </picture>
</a>

<h1 align="center">Yunoo</h1>

<p align="center">Yunoo runs a team of AI bots on your computer, with the coding agents you already have.</p>

<p align="center">
  <a href="https://code.yunoo.dev/download"><picture><source media="(prefers-color-scheme: dark)" srcset="./assets/readme/button-download-dark.webp"><img src="./assets/readme/button-download-light.webp" height="48" alt="Download"></picture></a>
  &nbsp;
  <a href="./docs/user/README.md"><picture><source media="(prefers-color-scheme: dark)" srcset="./assets/readme/button-docs-dark.webp"><img src="./assets/readme/button-docs-light.webp" height="48" alt="Read the docs"></picture></a>
</p>

<p align="center">
  <a href="./docs/user/bot-mail.md"><picture><source media="(prefers-color-scheme: dark)" srcset="./assets/readme/mail-dark.webp"><img src="./assets/readme/mail-light.webp" width="408" alt="They pass work along. One bot builds, another reviews, and you get the result."></picture></a>
  <a href="./docs/user/inbox.md"><picture><source media="(prefers-color-scheme: dark)" srcset="./assets/readme/inbox-dark.webp"><img src="./assets/readme/inbox-light.webp" width="408" alt="You make the calls. Questions, approvals and pull requests wait in one inbox."></picture></a>
  <a href="./docs/user/bots-settings.md#memory"><picture><source media="(prefers-color-scheme: dark)" srcset="./assets/readme/memory-dark.webp"><img src="./assets/readme/memory-light.webp" width="408" alt="They remember. Each bot takes notes and reads them before the next task."></picture></a>
  <a href="./docs/user/automations.md"><picture><source media="(prefers-color-scheme: dark)" srcset="./assets/readme/automations-dark.webp"><img src="./assets/readme/automations-light.webp" width="408" alt="Work that starts itself. Every Monday, on a new issue, or when another service calls."></picture></a>
  <a href="./docs/user/design.md"><picture><source media="(prefers-color-scheme: dark)" srcset="./assets/readme/design-dark.webp"><img src="./assets/readme/design-light.webp" width="408" alt="Ask for a screen. Compare three ideas, then comment on the one you keep."></picture></a>
  <a href="./docs/user/bot-keys.md"><picture><source media="(prefers-color-scheme: dark)" srcset="./assets/readme/keys-dark.webp"><img src="./assets/readme/keys-light.webp" width="408" alt="Give each bot its keys. Save an API key once, then choose which bots use it."></picture></a>
  <a href="./docs/user/vps.md"><img src="./assets/readme/server.webp" width="408" alt="They keep working. Run Yunoo on a server and answer from a browser."></a>
  <a href="./docs/user/spaces.md"><picture><source media="(prefers-color-scheme: dark)" srcset="./assets/readme/spaces-dark.webp"><img src="./assets/readme/spaces-light.webp" width="408" alt="One home per project. Bots only write to bots in the same space."></picture></a>
</p>

## Install

Get the file for your system from the [latest release](https://github.com/yunoostr/yunoo-board/releases/latest):

| System             | File ends in                           |
| ------------------ | -------------------------------------- |
| Mac, Apple silicon | `arm64.dmg`                            |
| Mac, Intel         | `x64.dmg`                              |
| Windows            | `x64.exe`, or `arm64.exe` on an Arm PC |
| Linux              | `x86_64.AppImage` or `amd64.deb`       |

On a server, or for the `yunoo` command alone:

```bash
curl -fsSL https://code.yunoo.dev/install.sh | sh
```

On Windows, run `irm https://code.yunoo.dev/install.ps1 | iex` in PowerShell. [Install Yunoo](./docs/user/install.md) has the details for each system, and [Yunoo on a VPS](./docs/user/vps.md) starts from a fresh server.

<details>
<summary>Verify a download</summary>

<br>

Download `SHA256SUMS` from the same release, then run this in the folder that holds your file:

```bash
# Linux
sha256sum -c SHA256SUMS --ignore-missing

# Mac
shasum -a 256 -c SHA256SUMS --ignore-missing
```

</details>

<details>
<summary>Build from source</summary>

<br>

You need [Vite+](https://viteplus.dev) (`vp`).

```bash
git clone https://github.com/yunoostr/yunoo-board.git
cd yunoo-board
vp i
vp run dev
```

Open the pairing URL it prints. The [development runbook](./docs/operations/00_development.md#first-checkout) covers ports and test data.

</details>

## Agents

Yunoo has no model of its own. It drives the agents installed on your machine, with your own subscription or API keys:

[Claude Code](./docs/user/providers-claude.md) · [Codex](./docs/user/providers-codex.md) · [OpenCode](./docs/user/providers-opencode.md) · [Grok Build](./docs/user/providers-grok.md) · [Google Antigravity](./docs/user/providers-antigravity.md) · [Kiro](./docs/user/providers-kiro.md) · [OhMyPi](./docs/user/providers-omp.md) · [Pi](./docs/user/providers-pi.md) · [Muse Code](./docs/user/providers-muse.md) · [fx](./docs/user/providers-fx.md) · GitHub Copilot and other [ACP](./docs/user/providers-acp.md) agents

Bots run on Claude Code, Codex or OhMyPi for now. The other agents work in threads without a bot.

Your code and prompts go straight from your machine to your provider. [Data Yunoo sends](./docs/user/telemetry.md) lists everything else that contacts another service.

## Links

- **Use it:** [user guide](./docs/user/README.md), [FAQ](./docs/user/faq.md), [releases](https://github.com/yunoostr/yunoo-board/releases)
- **Get help:** [support](https://code.yunoo.dev/support), [Discord](https://discord.gg/jn4EGJjrvv), [privacy](https://code.yunoo.dev/privacy)
- **Take part:** read [CONTRIBUTING.md](./CONTRIBUTING.md) before you open a pull request, and report a security problem through [SECURITY.md](./SECURITY.md)
- **See how it works:** [architecture](./docs/internals/01_architecture.md) and [all docs](./docs/README.md)

## Credits and license

Yunoo started from [T3 Code](https://github.com/pingdotgg/t3code) (MIT) and has since diverged: the bots, their mail and the inbox are new. The original copyright stays in the [LICENSE](./LICENSE). Yunoo is an independent project, not affiliated with or endorsed by T3 Tools, Inc.

The source code is under the [MIT License](./LICENSE). The license covers source code only, not names and logos; see [TRADEMARK.md](./TRADEMARK.md).
