# CLI reference (`yunoo`)

The `yunoo` command runs and manages Yunoo servers, background services, remote access, threads, workflows, and diagnostics. Run `yunoo --help` or `yunoo <command> --help` for full flags.

See [Install Yunoo](./install.md#command-line) for installation.

## Running and connecting

| Command                        | Description                                                                                                                                          |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `yunoo [path]` / `yunoo start` | Start a foreground server and open the web app (optionally in a project directory).                                                                  |
| `yunoo serve`                  | Start the server without opening a browser (`--lan`, `--tailscale-serve`, `--host`, `--port`, `--base-dir`).                                         |
| `yunoo app [path]`             | Open a directory as a project/thread in the running desktop app.                                                                                     |
| `yunoo up`                     | Interactive setup for remote access plus background service (`--tailscale`, `--ssh`, `--lan`, `--yes`). Lists the coding agents found on the server. |
| `yunoo status`                 | Show how other devices can reach this host (`--json`).                                                                                               |
| `yunoo pair`                   | Generate a one-time pairing URL / QR code (`--tailscale`, `--ttl`, `--label`, `--scope`).                                                            |

## Background service, install and updates

| Command           | Description                                                                                                                                         |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `yunoo protect`   | On Linux, run bots under an account of their own (`status`, `login`, `logout`, `--off`). See [Protect your apps](./bots.md#protect-your-apps).      |
| `yunoo service`   | Manage the background service (`install`, `status`, `restart`, `uninstall`, `protect [--undo]`). See [Background service](./background-service.md). |
| `yunoo install`   | Install this version as the `yunoo` command.                                                                                                        |
| `yunoo update`    | Move to the latest release, or to `<version>`, and restart the background service. See [Updating Yunoo](./updating.md).                             |
| `yunoo uninstall` | Remove the background service, the launcher, and every downloaded version. Keeps your projects, threads and worktrees (`--yes` skips the prompt).   |

## Threads, projects, and workflows

| Command          | Description                                                                                                                                                                                                      |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `yunoo thread`   | Script threads on the host (`start`, `send`, `show`, `list`; supports `--wait`, `--json`, `--worktree`, `--provider`, `--model`, `--option`). See [Host scripts](./outside-agents.md#host-scripts-yunoo-thread). |
| `yunoo project`  | Manage projects on the host (e.g. `yunoo project add <path> --track <folder>`).                                                                                                                                  |
| `yunoo workflow` | Start and steer durable workflows (`start`, `list`, `show`, `resume`, `cancel`, `questions`, `signal`, `withdraw`, `hooks`, `store`). See [Workflows](./workflows.md).                                           |

## Environments, auth, themes, and policy

| Command             | Description                                                                                                                                                                                                        |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `yunoo environment` | Name this environment on every device (`yunoo environment name "Big Box"`, `--reset`), or link peer environments (`link <addr> --pairing-code <code> --access <mode>`, `--from <file>`, plus `list` and `unlink`). |
| `yunoo auth`        | Manage pairing codes and sessions (`pairing create/list/revoke`, `session issue/list/revoke`).                                                                                                                     |
| `yunoo theme`       | Manage server-published themes (`set <id>`, `clear`, `show`). See [Appearance](./appearance.md#environment-themes).                                                                                                |
| `yunoo policy`      | Validate, inspect, and generate MDM/GPO templates for [managed policies](./managed-policy.md) (`check`, `show`, `settings`, `templates`).                                                                          |

## Diagnostics and maintenance

| Command               | Description                                                                                                |
| --------------------- | ---------------------------------------------------------------------------------------------------------- |
| `yunoo doctor`        | Inspect database size and reclaim disk space (`--dry-run`, `--fix`); names a settings file it cannot read. |
| `yunoo browser setup` | One-time Linux host setup (AppArmor sandbox profile, libraries, fonts) for the headless preview browser.   |
| `yunoo trace summary` | Summarize local server trace latency and errors (`--since 30m`, `--limit 50`).                             |
| `yunoo triage`        | Launch Claude Code, Codex, or Antigravity in your terminal with the Yunoo triage playbook.                 |
