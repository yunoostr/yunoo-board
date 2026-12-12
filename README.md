<div align="center">

<h1>Meet <img src="./assets/brand/mark-128.png" alt="yunoo" width="64" align="absmiddle" /> yunoo</h1>

<p>A team of coding bots on your machine. Each bot has a role, they pass work to each other, and you make the calls.</p>

**Unofficial fork, not affiliated with the original project. See [Fork](#fork).**

<img src="./assets/brand/banner.png" alt="Thomas reviews a pull request and hands the fix to Arthur, Etienne checks the migration and waits for your go, Camille is typing." width="100%" />

</div>

yunoo runs coding agents on your machine and gives them one fast interface. The direction of the project is a team of bots in a coding interface, where each bot has a role and they work together on the same project. This is under construction and not delivered yet.

It drives the agents you already have installed and signed in to, such as Claude Code, Codex, OpenCode, or any [ACP](./docs/user/providers-acp.md) agent. yunoo does not resell tokens.

## Install from source

You need [Vite+](https://viteplus.dev) (`vp`) and at least one installed, signed-in agent. For example, run `claude auth login` for [Claude Code](https://claude.com/product/claude-code) or `codex login` for [Codex CLI](https://developers.openai.com/codex/cli).

```bash
git clone https://github.com/yunoostr/yunoo-board.git
cd yunoo-board
vp i
vp run dev
```

Open the pairing URL that `vp run dev` prints. The [development runbook](./docs/operations/00_development.md#first-checkout) has ports and test data, and [Install yunoo](./docs/user/install.md#providers) has the steps for each agent.

Download the desktop app or the `yunoo` command from the [latest release](https://github.com/yunoostr/yunoo-board/releases/latest). The mobile apps, the cloud relay and automatic updates are not available in yunoo.

## Documentation

- [User guide](./docs/user/README.md)
- [Install and first run](./docs/user/install.md)
- [Permission modes](./docs/user/permission-modes.md)
- [Source control](./docs/user/source-control.md)
- [FAQ](./docs/user/faq.md)

[All docs](./docs/README.md) has the full list. The [architecture overview](./docs/internals/01_architecture.md) explains how it works.

## Contributing

Read [CONTRIBUTING.md](./CONTRIBUTING.md) before you open a pull request.

## Fork

yunoo is an unofficial fork of [T3 Code](https://github.com/pingdotgg/t3code) (`pingdotgg/t3code`). It is not affiliated with, endorsed by, or maintained by T3 Tools, Inc.

The source code is licensed under the [MIT License](./LICENSE), with the original copyright kept. The MIT license covers the source code only, not T3 Tools, Inc.'s trademarks. See [TRADEMARK.md](./TRADEMARK.md).
