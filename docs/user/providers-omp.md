# OhMyPi

Run [OhMyPi](https://github.com/can1357/oh-my-pi) (`omp`, **19.7.0+**) in Yunoo with your own models, logins, extensions, skills, and session history. Yunoo talks to it over [ACP](./providers-acp.md) (`omp acp`). OhMyPi is open source under the MIT license.

## Set up OhMyPi

1. Install `omp` on the server machine, with one of:
   - `curl -fsSL https://omp.sh/install | sh`
   - `brew install can1357/tap/omp` (Homebrew may ask you to trust the tap first: `brew trust can1357/tap`)
   - `bun install -g @oh-my-pi/pi-coding-agent`
2. Run `omp login` in a terminal on the server (over SSH for remote hosts), or set your model provider's API key in the instance's environment variables.
3. Open **Settings → Providers**, enable **OhMyPi**, and refresh. Set **Binary path** if `omp` isn't on `PATH`.

If OhMyPi is installed but has no usable model, the card says no model is ready until you log in or add a key. A version below 19.7.0 is reported as too old.

- **Launch arguments**: Extra flags passed after `omp acp`. Flags Yunoo sets itself (`--mode`, `--approval-mode`, `--yolo`, `--cwd`, `--continue`, `--resume`, `--no-session`, and similar) are rejected.
- **Updates**: Update OhMyPi yourself with `omp update` or your package manager. Yunoo has no one-click update for it.
- **Slow check**: If a working `omp` times out during the readiness check, raise `YUNOO_OMP_PROBE_TIMEOUT_MS` ([provider check timeouts](./install.md#provider-check-timeouts)).

## Models and effort

- **Models**: Listed from `omp models`, grouped by model provider (Anthropic, OpenAI, and so on). **OhMyPi default** keeps whatever model `omp` would use on its own.
- **Effort**: Models that reason have a **Thinking** selector (Off, Auto, and the model's own levels). Until you pick one, OhMyPi keeps its own level.
- **Custom models**: Add unlisted models under **Custom models** as `<provider>/<model-id>`. OhMyPi checks them on the next message.

The model list is read without loading extensions, so a model that only an extension registers may be missing from it. Add it as a custom model.

## Permission modes

- **Supervised**: OhMyPi asks before the actions its approval rules cover, and the requests show in chat with OhMyPi's own choices (allow once, always allow in this session, reject) plus **Cancel**.
- **Full access**: OhMyPi runs in its `yolo` mode and doesn't ask for ordinary tool calls. It can still ask about folders outside the thread's, critical commands, and its own `prompt` policies.

**Auto** and **Auto-accept edits** aren't offered, and a thread that asks for them runs as Supervised. OhMyPi's own "write" mode also approves writes outside the thread's folders, so it can't stand in for **Auto-accept edits**. See [permission modes](./permission-modes.md#provider-differences).

- **Switching mode**: ACP has no per-session approval setting, so Yunoo relaunches `omp acp` with the new mode and reopens the same OhMyPi session. The conversation and thread stay. A change during a turn applies from the next message; the running turn keeps its mode, and **Stop** is the only immediate stop.
- **Extensions run at start**: OhMyPi loads your extensions when it starts, as it does in your terminal. A freshly cloned repository can therefore run its `.omp/extensions/*.ts` before any approval, even in **Supervised**. Only open projects you trust, or add `--no-extensions` to **Launch arguments**.

## Sessions

- **Resume**: A thread reopens OhMyPi's saved session after a restart, without replaying it. If OhMyPi can't resume it, the turn starts a new session with the thread history and says so.
- **Import**: Expand the OhMyPi card in **Settings → Providers**, choose a project, and select **List sessions** to turn sessions started in a terminal into Yunoo threads.
- **Fork**: Forking a thread copies OhMyPi's session as it stands now (`session/fork`). OhMyPi can't fork from an earlier turn natively.
- **Rollback**: Reverting to an earlier message with **Revert files too** ([composer](./composer.md)) puts the files back. OhMyPi can't rewind its own conversation, so the next turn starts a fresh session with the kept history.
- **Steering**: A message sent during a turn is queued and read at OhMyPi's next tool batch or model call. If the turn ended meanwhile, it is sent as a normal message.
- **Compaction**: `/compact` works, and OhMyPi's automatic compaction shows in the thread.
- **Text generation**: Pick an OhMyPi model under **Settings → Threads → Text generation model** to write titles, commit messages, and PR descriptions. Each run is a short-lived `omp acp` with always-ask approvals and low thinking, and its session file is deleted after. Until you pick a model, OhMyPi writes these texts only when Codex can't, and only with a light model it lists ([which ones](./text-generation.md)).
- **Multiple instances**: Add extra OhMyPi instances for separate accounts or API keys.

## Bots

[Bots](./bots.md) can run on OhMyPi models. A bot's instructions (`SOUL.md`) and enabled skills are fixed when `omp` starts, so a thread that is already open sees a change only after the process restarts (a mode change or a crash). Skills from your Claude Code setup (`~/.claude/skills`) aren't available under OhMyPi unless you copy them into the bot's folder. `omp` finds a project's `.claude/skills` and `.omp/skills`, and `~/.omp/agent/skills`, on its own.

## Not supported

- **Plan mode**: No plan toggle for OhMyPi threads.
- **Subagents as child threads**: Yunoo's own `delegate_task` works, but OhMyPi's built-in subagents don't open child threads.
- **Sign in button**: Log in with `omp login` or an API key (above).
- **One-click update**: Use `omp update`.
