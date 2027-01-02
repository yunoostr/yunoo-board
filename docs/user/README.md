---
slug: how-yunoo-works
---

# How Yunoo works

Yunoo is a team of coding bots, each with a name, a job and its own skills. They plan, write, review and test on your computer, pass the work along by mail, and put only the decisions in your inbox.

![Six bots work on their own. Only what needs you reaches your inbox: a plan, a question or a pull request.](./images/team.svg)

## Start here

- [Install Yunoo](./install.md): the desktop app, or the `yunoo` command.
- [Your first bot](./bots.md): create a bot and hand it an issue.
- [Install Yunoo on a VPS](./vps.md): one command from a fresh server to your first thread.
- [Run Yunoo on a server](./background-service.md): keep the team working on an always-on machine.

## What runs where

Your bots work through the coding agents already installed on your computer (or server). Yunoo gives you one fast, unified interface to the team across **desktop** and **web**.

> The mobile apps, the cloud relay and automatic updates are not available in Yunoo. Pages that describe them are kept for reference.

![You work in the desktop app, a browser or your phone's browser. Yunoo, the agents and your projects are on your computer or server. The agents call your provider, such as Anthropic or OpenAI, on your own account.](./images/how-it-works.svg)

### Core concepts

- **Host (Environment) vs. Clients**: A Yunoo **server** runs on the machine that holds your code and provider CLIs (your laptop, desktop, workstation, or VPS). Your desktop app and browser are **clients** connected to one or more environments.
- **Yunoo is not a harness on its own**: It drives the agent harnesses you already have—Claude Code, Codex, Grok Build, Google Antigravity, OpenCode, Kiro, [OhMyPi](./providers-omp.md), Pi, Muse Code, fx, or any [ACP](./providers-acp.md) agent. You can switch providers or models mid-thread and even let one agent delegate tasks to another.
- **Projects**: A project points to a folder on an environment (a single Git repo, a [multi-repo folder](./multi-repo-projects.md), or a plain folder). You can also start scratch threads [without a project](./thread-sidebar.md#start-without-a-project).
- **Threads & Worktrees**: Each task gets its own **thread**. Run a thread in the project's main checkout, or choose **New worktree** to give it an isolated Git branch and working directory so multiple agents can work in parallel without stepping on each other.
- **Bots**: Named teammates with a role, a model, instructions and a memory. They take tasks, write to each other, and bring you the decisions that are yours ([Bots](./bots.md)).
- **Permission modes**: Control per thread whether an agent asks before acting (**Supervised**), auto-approves file edits (**Auto-accept edits**), uses provider auto-review (**Auto**), or runs without prompts (**Full access**).

## Prerequisites and expectations

- **Bring your own subscription or API keys**: Yunoo does not resell tokens. You need at least **one installed, authenticated provider** on the host machine before starting a thread (Codex via ChatGPT and Google Antigravity can install and sign in directly from Yunoo).
- **Code stays on your machine**: Your code and prompts go directly from your host machine to your chosen provider—never through Yunoo servers.
- **Your host must stay awake**: Remote clients are remote controls. If the host machine sleeps or shuts down, agents pause until it wakes. Use the [background service](./background-service.md) for always-on hosts.
- **Git is optional but unlocks the best features**: Branching, isolated worktrees, turn diffs, and one-click PRs require a Git repository (and a signed-in host CLI or token for PRs/issues).
- **No local-model focus**: Yunoo is designed for frontier coding agents (though OpenAI-compatible local endpoints like Ollama can be used for lightweight [text generation](./text-generation.md) like thread titles).
- **Device vs. server settings**: Appearance, keybinding preferences, and saved PR views live per device; provider configs, thread rules, worktree cleanup, and scheduled tasks live on each server environment (with per-project overrides).

## Quickstart

1. **Install Yunoo** on the machine where your agents will run ([Install Yunoo](./install.md), or [on a VPS](./vps.md)).
2. **Set up at least one agent** via the [Welcome page](./welcome-page.md) or **Settings → Providers** (for example, `claude auth login` or `codex login`).
3. **Open or clone a project** and start a thread ([Working with threads](./thread-sidebar.md)).
4. **Optional — connect another computer**: Run `yunoo up` on the host ([Remote access](./remote-access.md)).

---

## Documentation index

### Getting started

- [Install Yunoo](./install.md): Desktop app, `yunoo` CLI, WSL, and provider setup.
- [Install Yunoo on a VPS](./vps.md): From a fresh server to your first thread, with Tailscale or SSH.
- [Welcome page](./welcome-page.md) — First-run setup and importing existing Claude, Codex, and Pi sessions.
- [FAQ](./faq.md): Common questions on pricing, subscriptions, privacy, limits, and troubleshooting.

### Your team

- [Bots](./bots.md) - Create a bot, pick its model and skills, the templates, and the Team lead.
  - [Create](./bots.md): What you fill in, the templates, and the environment a bot lives on.
  - [Work](./bots-work.md): Give it a task, follow its main chat, and read its face.
  - [Settings](./bots-settings.md): Instructions, model, rights, skills, memory and face.
  - [Automations](./bots-automations.md): Wake it up at a time, at an interval or from another service.
  - [Files](./bots-files.md): Where it is saved, and how to get it back.
- [Keys for your bots](./bot-keys.md) - Save a key once, choose which bots get it, and what the vault doesn't do.
- [Inbox](./inbox.md) - Questions, approvals, plans and pull requests that wait for you, and the sidebar badge.
- [Mail between bots](./bot-mail.md) - Handoffs, questions and replies, how a loop is stopped, and what comes to you.
- [Spaces](./spaces.md) - Keep the bots of each project apart, and who can write to whom.
- [Issues](./issues.md) - Issues kept by Yunoo, and assigning one to a bot that posts a plan and waits for your go.
- [Automations](./automations.md): Where they are, how to pause one, and what to do when a machine has them stopped.
- [Design](./design.md): Ask a bot for a screen, compare several directions, comment, and draw by hand.

### Everyday work

- [Working with threads](./thread-sidebar.md) — Starting threads, scratch threads, pinning, settling, snoozing, archiving, and side chats.
- [Messages and context](./composer.md): Composer formatting, attachments, queueing/steering, `@` threads/models, `#` PRs, `/goal`, stash, and rewind.
- [Permission modes](./permission-modes.md): Supervised, Auto-accept edits, Auto, Full access, push-hook prompts, and provider differences.
- [Diffs and workspace files](./diffs.md): Turn diffs, branch comparisons, commits view, file editor, and inline review comments.
- [Source control](./source-control.md) — GitHub, GitLab, Forgejo/Gitea, Bitbucket, Azure DevOps, GitCafe, Cursor Origin, Linear and Jira issues, PR review guides, stacks, and PR watching.
- [Activity log](./activity-log.md): Inspecting tool calls, hiding work logs / Zen mode, and screen reader announcements.
- [Subagents and delegation](./subagents.md) — Parallel Yunoo-delegated and provider-native subagents.
- [Context in portable handoffs](./portable-handoffs.md): How conversation context transfers across provider switches and forks.
- [Files in question answers](./question-attachments.md) — Attaching files and images when answering agent questions.
- [Terminal](./terminal.md) — Integrated host terminals, scrollback limits, custom shells, and fish config.

### Tools

- [Built-in browser](./browser.md): Preview tabs, profiles, viewports, element picker, annotations, recordings, and agent browser access.
- [Import browser sessions](./browser-import.md): Copying cookies from another browser into the desktop preview browser.
- [Use Yunoo as your default browser](./default-browser.md): Opening links and HTML files in Yunoo on macOS.
- [Devices](./devices.md): Live iOS Simulators, Android Emulators, physical Android devices, SSH device hosts, and Simlock pools.
- [Visual replies and MCP apps](./html-renders.md): Inline HTML charts/diagrams/mockups and interactive MCP Apps.
- [SnapShots](./snap-shot.md) — Desktop window capture with accessibility text attached to drafts.
- [Voice input](./voice-input.md) — On-device, environment, and cloud speech-to-text dictation and transcript cleanup.
- [Prompt links](./prompt-links.md): Shareable prefilled draft links and thread links.

### Projects and settings

- [Settings and project overrides](./project-settings.md): Scope inheritance, pinning/archiving projects, worktree cleanup, scheduled tasks, and webhooks.
- [Project configuration (`yunoo.json`) and actions](./yunoo-json.md) — Checked-in repo config, setup/dev/settle scripts, and schema reference.
- [Projects with several repositories](./multi-repo-projects.md): Multi-repo folders, external folders, submodules, and custom worktree layouts.
- [Workflows](./workflows.md) — Durable multi-stage TypeScript workflows with schedules, webhooks, and approvals.
- [Let an online service start an automation](./automation-calls.md) - Open one address to the Internet, what becomes public, and what closes it.
- [Text generation models](./text-generation.md) — Fast/cheap API models for titles, commits, PR descriptions, and voice cleanup.
- [MCP servers and skills](./tools.md) — Adding MCP servers to agent sessions and hiding skills, in `settings.json`.
- [Appearance and themes](./appearance.md): Built-in themes, custom palettes/CSS, background images, LaTeX math, and environment themes.
- [Custom frontends on desktop](./custom-frontends.md): Hot reload a worktree or use your own build with your existing environments.
- [Keybindings](./keybindings.md): Shortcuts, `keybindings.json` syntax, and `when` conditions.
- [Keyboard focus](./keyboard-focus.md): Full keyboard workspace navigation (`F6`, sidebar, and settings).

### Providers

- [Codex](./providers-codex.md) — ChatGPT sign-in, CLI/shadow-home multi-account, image generation, async questions, Daybreak.
- [Claude](./providers-claude.md) — Multi-account `CLAUDE_CONFIG_DIR`, idle compaction, skills, MCP OAuth, Claude in Chrome, OpenRouter.
- [Grok Build](./providers-grok.md) — SDK sign-in, existing threads, MCP/plugins, and permissions.
- [Antigravity](./providers-antigravity.md) — Managed runtime, Google/Vertex sign-in methods, skills, and quotas.
- [OpenCode](./providers-opencode.md) — OpenCode 1.x/2.x, local vs. external servers, compaction, and approvals.
- [Kiro](./providers-kiro.md) — Kiro CLI V3, custom agents, and permissions.
- [OhMyPi](./providers-omp.md) — OhMyPi (`omp`) setup, models, permissions, and sessions.
- [Pi](./providers-pi.md) — Pi setup, extensions, thinking/speed tiers, and folder trust.
- [Muse Code](./providers-muse.md) — Muse CLI, `META_API_KEY`, and limitations.
- [fx](./providers-fx.md) — fx backends, effort, skills, and permissions.
- [ACP providers](./providers-acp.md) — ACP Registry agents and local ACP commands.

### Connections

- [Remote access](./remote-access.md) — LAN/Tailscale pairing, desktop SSH, multi-route failover, load balancing, and linked environments.
- [Outside agents](./outside-agents.md): Connecting Claude Code, Codex, ChatGPT, or bots to Yunoo over MCP, plus `yunoo thread` host scripting.
- [Secrets](./secrets.md) — 1Password CLI references and private in-thread agent secret cards.
- [1Password service account](./secrets-1password-service-account.md) — Headless 1Password setup with a service account token.
- [1Password Connect](./secrets-1password-connect.md) — Headless 1Password setup with a Connect server.

### Maintenance

- [Running Yunoo in the background](./background-service.md): Background user service, `service.env`, Linux OOM protection, and `yunoo doctor`.
- [Updating Yunoo](./updating.md) - Updating from a release or source, providers, and restart continuation.
- [Usage and limits](./usage.md) — Token/cost tracking, custom model pricing, pooled subscription quotas, CLIProxyAPI hubs, and HTTP quota sources.
- [Maintenance, power, and diagnostics](./diagnostics.md): Background activity profiles, keep awake, Diagnostics UI, and `yunoo trace`.
- [CLI reference (`yunoo`)](./cli.md): Complete overview of `yunoo` subcommands.
- [Data Yunoo sends and diagnostics](./telemetry.md) - What leaves your machine and OTLP export.
- [Triage an issue](./triage.md) - Letting an agent investigate a Yunoo bug and draft an issue, in the app or with `yunoo triage`.
- [Managed policy](./managed-policy.md): Machine-wide enterprise configuration via JSON, macOS profiles, and Windows GPO/registry.
- [Open source licenses](./open-source-licenses.md): Viewing third-party license notices in the app.
