# Contributing to yunoo

yunoo is a team of coding bots on your machine: each bot has a role, they pass work to each other, and you make the calls. It is built by a small team. It started from [T3 Code](https://github.com/pingdotgg/t3code) and is not affiliated with it.

This page covers how to set up the repository, what to run before you open a pull request, how a change gets from your branch to a release, and where the docs live.

## What we accept

We accept bug fixes: a crash, a regression, a real performance problem. A change to how the product behaves is a feature, even when the PR calls it a fix.

For anything else, open an [issue](https://github.com/yunoostr/yunoo-board/issues) or a discussion first and wait for an answer. We close pull requests for these unless a maintainer asked for them:

- new features and UI overhauls
- new providers
- architecture changes (extensions, plugins, new connection methods)
- new source control methods and providers
- new auth methods
- new platforms

Review time is what we run short of, so a small PR that fixes one clear bug moves fastest. You can help without writing code: point duplicates to the original issue, say when an open issue no longer happens on the latest release (with the version), and link what replaced a dead PR. Search the open PRs before you start. If one covers your bug, test it and comment with what you saw.

Report security problems through [private vulnerability reporting](SECURITY.md), not in a public issue.

## Architecture at a glance

![Desktop, web and mobile clients connect to the yunoo server over WebSocket. The server holds the bots, the orchestration and the state, and drives the provider CLIs installed on your machine.](docs/images/contributing-architecture.svg)

The server owns everything that touches the machine: provider processes, terminals, Git, checkpoints and the database. Clients only send commands and render state, so a remote client never uses its own filesystem or credentials in place of the server's. The desktop app bundles a server and follows the same rule.

The wire types live in `packages/contracts`, the connection and state code shared by the clients in `packages/client-runtime`. Read [architecture](docs/internals/01_architecture.md) and the [glossary](docs/internals/00_glossary.md) before you touch orchestration, and the [internals index](docs/README.md#internals-in-reading-order) for the other areas.

## Set up

Install [Vite+](https://viteplus.dev/guide/). Its `vp` command brings the Node version pinned in `package.json`.

```sh
curl -fsSL https://vite.plus | bash
git clone https://github.com/yunoostr/yunoo-board.git
cd yunoo-board
vp i
vp run dev
```

On Windows, clone with `git clone -c core.longpaths=true` and install Vite+ with `irm https://vite.plus/ps1 | iex`. A [dev container](docs/operations/01_devcontainer.md) works too.

Open the pairing URL that `vp run dev` prints: the bare origin does not sign a new browser in. You need at least one installed, signed-in agent such as Claude Code or Codex to run a real thread. `vp run dev` also registers a free `Replay (dev)` provider that streams recorded transcripts, which is enough to check most interface changes.

| Command                | Starts             |
| ---------------------- | ------------------ |
| `vp run dev`           | server and web app |
| `vp run dev:desktop`   | the Electron app   |
| `vp run dev:server`    | the server alone   |
| `vp run dev:web`       | the web app alone  |
| `vp run dev:marketing` | the marketing site |

For mobile, see [apps/mobile/README.md](apps/mobile/README.md). Ports, test data, sharing a dev server over Tailscale and the other options are in the [development runbook](docs/operations/00_development.md).

Three things to avoid while you work:

- Do not point a dev server at `~/.yunoo/userdata`. That is a real install's database. A linked worktree seeds its own copy under `.yunoo/userdata`.
- Do not set `VITE_HTTP_URL` or `VITE_WS_URL`. Dev is single-origin and Vite proxies `/api` and `/ws`; setting them bakes `localhost` into the bundle.
- Do not kill processes by name or path pattern (`pkill -f`). Stop only a PID you started, because other dev servers run on the same machine.

## Before you push

```sh
vp run check:changed
```

This runs what CI runs for a small change, on the files your branch touches: format, lint, unused code, i18n catalogs, typecheck of the affected packages and the tests next to your changes. Do not run the repo-wide checks (`vp check`, `vp run -r test`); CI owns the full suite.

To iterate faster:

| Task                       | Command                                              |
| -------------------------- | ---------------------------------------------------- |
| Run some tests             | `vp test run <files>` (add `-t "<name>"` for a case) |
| Typecheck                  | `vp run typecheck`                                   |
| Lint or format given files | `vp lint <files>`, `vp fmt <files>`                  |

`vp i` installs a pre-commit hook that formats and lints the files you stage.

The checks CI runs depend on what your PR touches:

![The Changes job sorts a pull request into one of four paths: docs only, small change, change to the app launch, or twenty packages or more. Every path ends in the check status.](docs/images/contributing-ci-paths.svg)

A few things that checks cannot decide for you:

- **User-facing text** is translated. Run `vp run i18n:generate` after you add or change copy, then fill in the catalogs under `apps/{web,mobile}/src/i18n/translations`. See [Translating the UI](docs/internals/14_i18n.md).
- **Tests.** A fix needs proof in the PR, and not always a new test. [Testing](docs/internals/15_testing.md) has the bar for committing one.
- **Interface changes** get one pass in a real client before you ask for review: walk the flow as a user would and look at the result.
- **Every surface.** A change that works in the chat view may be missing from Settings, the command palette, keybindings, desktop or mobile. The checklist in the [development runbook](docs/operations/00_development.md#before-calling-frontend-work-done) is the one to walk.

## Commits and pull requests

![A change goes through six steps: branch, pull request, CI checks, review, squash merge, release.](docs/images/contributing-life-of-a-change.svg)

**Branch** from a fresh `origin/main`, one branch per problem.

**Commit messages** use a conventional title in plain language, 72 characters at most:

```text
fix(web): new threads no longer spike CPU
feat(marketing): deploy from main on code.yunoo.dev (YB-215)
ci(release): sign and notarize the macOS app and CLI archive (YB-193)
```

The scope is the app or package (`web`, `server`, `desktop`, `marketing`, `ci`, `docs`). Maintainers add the Linear issue key in parentheses when the work has one. GitHub appends the PR number on merge.

**One problem per PR.** Include every change the fix needs across contracts, server, clients, tests and docs. Cleanups, refactors and a second fix go in their own PRs.

**The description** follows [the template](.github/pull_request_template.md): the problem, the change, why it is in scope, and how you checked it. "Tests pass" is not evidence; say what you ran and what you saw. UI changes need before and after screenshots, and a short video when the change is about motion or timing. Upload them to the PR, never commit them (CI rejects files under `.github/pr-assets`). If an agent did the work, end the description with the model and harness.

Commit titles are in English. PR titles and descriptions can be in English or French. Code, comments and docs are in English.

**Keep the branch up to date.** `main` requires it. When `main` moves, run `gh pr update-branch <number> --rebase`, or merge `origin/main` into your branch. Never force-push.

Do not commit secrets, `.env` files, build output, plans or research notes. If an agent works on the repository, it reads [AGENTS.md](AGENTS.md).

## Review

`main` is protected by a ruleset. A change reaches it only through a pull request, the `check` status must be green, the branch must be up to date with `main`, and `main` cannot be force-pushed or deleted. We merge with a squash, so each PR becomes one commit on `main`.

A maintainer reads every PR and merges it. Please do not merge your own. Reply to each comment, push the fix, and say when you disagree and why. Review bots may also comment; check each finding against the source, fix the real ones and say why you dismiss the others.

A PR that breaks a rule here gets a comment that names the rule and says how to fix it. It closes 72 hours later unless you reply or push. After a closure, fix the problem and comment, or open a focused replacement that links the old PR. We do not owe a review or a merge, even to a PR that follows every rule.

Spam through automation, repeated pings, arguing a closure and opening a second account to get around a limit get you banned.

## Documentation

| Where                                                | What it holds                                                                 |
| ---------------------------------------------------- | ----------------------------------------------------------------------------- |
| [docs/user](docs/user/README.md)                     | How to use the product, in its own voice: tasks, what is unintuitive          |
| [docs/internals](docs/README.md)                     | Architectural decisions, cross-component constraints and traps the code hides |
| [docs/operations](docs/operations/00_development.md) | Setup, release and debugging runbooks for maintainers                         |
| [AGENTS.md](AGENTS.md)                               | Commands, hard rules and conventions for agents, with links to the docs       |

Most changes need no doc change. Check whether yours makes a page wrong, and fix that page. Internal docs record why, not what: do not list fields or file catalogs, and rewrite a paragraph when a decision changes instead of appending a second one. The rules are in [docs/README.md](docs/README.md#working-on-yunoo).

A PR that only touches `docs/` or root Markdown files runs only the format check.

## Releases

Contributors do not cut releases; maintainers do. The tag is the source of truth for the version.

1. Check that `main` is green and holds the commit to release.
2. Push a tag `vX.Y.Z` on that commit. The [release workflow](.github/workflows/release.yml) builds the desktop apps and the CLI archives, launches the apps it can on a smoke fixture, and creates a draft release.
3. Open the draft, check the files and the notes, and publish it.

Only a commit on `main` can be released, and a version with a suffix such as `0.2.0-rc.1` is a prerelease. The [release runbook](docs/operations/03_release.md) has the file list, signing credentials, a rehearsal run that publishes nothing, and how to remove a bad release.

Published builds are at [github.com/yunoostr/yunoo-board/releases](https://github.com/yunoostr/yunoo-board/releases). To install the `yunoo` command from the latest one:

```sh
curl -fsSL https://code.yunoo.dev/install.sh | sh
```

## Forks and branding

The source code is MIT licensed, so you are welcome to fork it. The license covers source code only, not yunoo's name or branding: see [TRADEMARK.md](TRADEMARK.md).
