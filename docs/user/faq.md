# FAQ

## Is Yunoo a harness?

No. A harness turns an LLM into an agent (tools, execution loop, and results), like Claude Code's Agent SDK or Codex App Server. Yunoo drives those harnesses through one fast interface; it does not work without at least one installed agent.

Bring your own: Claude Code, Codex, Grok Build, OpenCode, Google Antigravity, Kiro, OhMyPi, Pi, Muse Code, fx, or any [ACP agent](./providers-acp.md). See [Provider setup](./install.md#providers).

## Why use Yunoo instead of Claude Code or the Codex app?

- **Bring your own subscription**: Use Claude, Codex, and every other agent you already have installed in one place.
- **Remote-first**: Run `yunoo up` on any box and drive it from anywhere.
- **Open source (MIT)**: Fork the source code under your own branding if you ever want something different.

## Can I use Yunoo with my Claude Code subscription?

Yes.

## How much does Yunoo cost?

Nothing. You pay your own model/agent providers.

## Can I fork or redistribute Yunoo?

Yes. The source code is licensed under the [MIT License](https://github.com/yunoostr/yunoo-board/blob/main/LICENSE). [Credits and license](https://github.com/yunoostr/yunoo-board#credits-and-license) says what Yunoo started from and what the license does not cover.

## How do I use Yunoo remotely?

Your agents run wherever the Yunoo server runs (desktop, server, or VPS). Run `yunoo up` on that machine and connect via LAN or Tailscale. See [Remote access](./remote-access.md).

## Will I get banned for using my subscription?

We can't promise either way: the provider decides. Yunoo runs each provider's official tools (its CLI, SDK or agent) with your own account. For some providers it also uses your sign-in to ask their service directly for your models or your limits. Your use stays subject to the provider's terms. Those terms differ from one provider to the next and can change, so read the ones that apply to your account before you connect it, above all if you plan to run bots on a schedule or several agents at once.

## Can I add a bunch of accounts for one provider?

Yunoo intentionally does not include an automatic multi-account switcher because a provider may not allow it. Adding a separate work/personal account is supported ([Codex](./providers-codex.md#use-multiple-accounts), [Claude](./providers-claude.md#multiple-accounts-and-presets)). For larger pools managed externally (e.g. via [CLIProxyAPI](https://github.com/router-for-me/CLIProxyAPI)), Yunoo can display pooled limits under Usage ([Connect a hub](./usage.md#connect-a-cliproxyapi-hub)).

## Can I use an API key or OpenRouter instead of a subscription?

Yes. Add another provider instance in **Settings → Providers** with its own environment variables and endpoint (your subscription setup stays untouched). See [OpenRouter for Claude](./providers-claude.md#openrouter-and-local-routers) and [Providers](./install.md#providers).

## Does Yunoo support local models?

No. Yunoo focuses on frontier coding agents.

## Does my code go to Yunoo servers?

No. Code and prompts go directly from your machine to your chosen provider.

Yunoo sends no product usage data, but a few features contact other services, such as Google for site icons and Expo for phone notifications. The desktop app asks GitHub whether a new version exists at launch and every 4 hours, without any identifier; **Settings → About → Updates → Check for updates automatically** turns that off. See [Data Yunoo sends](./telemetry.md).

## Worktrees are eating my disk. How do I clean them up?

Enable automatic cleanup or run **Delete now** in **Settings → Worktrees → Cleanup**. See [Storage cleanup](./project-settings.md#storage-cleanup).

## Is there voice input?

Yes. On macOS 26 and later the desktop app can transcribe on your Mac; otherwise it uses your environment or a cloud provider you choose. See [Voice input](./voice-input.md).

## Does it work on Windows, Mac, and Linux?

Yes, all three (desktop app and CLI). Note: there is no standalone `yunoo` binary for Intel Macs (use the desktop app there), and Windows users can also run agents inside WSL. See [Install](./install.md).

## Why is my provider not showing up?

Usually the provider CLI is not installed, not signed in, or not on the `PATH` of the **server machine** (especially with version managers). Authenticate on the server machine first (e.g. `codex login` or `claude auth login`) and set **Binary path** in **Settings → Providers** if needed.
