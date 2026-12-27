# Yunoo

Yunoo is a GUI for coding agents: a Node WebSocket server wraps provider CLIs and serves web, desktop (Electron) and mobile clients. Layout and domain terms: [docs/internals/00_glossary.md](docs/internals/00_glossary.md) and [01_architecture.md](docs/internals/01_architecture.md). Read the internal doc for an area before changing it ([docs/README.md](docs/README.md) lists them).

## Commands

- Install: `vp i` (wait while `.yunoo/setup-running` names a live PID).
- Before a PR's first push: `vp run check:changed`. After a small fix: tests and typecheck of what it touches. Do not run repo-wide checks; CI owns them.
- Iterate with `vp test run <files>` and `vp run typecheck`. More in [development](docs/operations/00_development.md#checks).
- CI runs notify the account that triggers them: draft PR, one push per batch, prove locally. [CI rules](docs/operations/00_development.md#agent-rules-for-ci-runs).
- Dev servers, test data, sharing: [agent rules](docs/operations/00_development.md#agent-rules-for-dev-servers-and-test-data).

## Hard rules

- No `any` or `unknown` types. Infer, or decode with a schema at the boundary.
- Never `pkill -f` or kill a PID found by matching a name or path. Kill only a PID you captured at spawn.
- Never start a server against `~/.yunoo/userdata`, open it read-write or clean it up. Make a copy with `vp run migrate-dev-db`: a plain copy runs the owner's scheduled tasks a second time.
- Never set `VITE_HTTP_URL` or `VITE_WS_URL` in dev. Vite proxies `/api`, `/ws`, `/oauth` and `/.well-known` on one origin.
- No force-push. Update the branch only when GitHub reports a conflict or you are asked to: `gh pr update-branch <n> --rebase`, or merge `origin/main`.
- Never change repository settings, environments or secrets, and never print a secret.
- Open a PR only when asked. PRs are squash-merged; one request is one PR. Conventional commit titles in English, 72 characters max.
- Do not edit or import from `.repos/` (vendored, read-only).
- Do not commit plans, research notes or scratch files.

## Conventions worth knowing

- Wire changes go in `packages/contracts`. Shared client logic goes in `packages/client-runtime`.
- Server features are Effect services ([02_effect-services.md](docs/internals/02_effect-services.md)). Client mutations follow [09_connection-runtime.md](docs/internals/09_connection-runtime.md).
- User-facing copy is translated: `vp run i18n:generate` in `apps/web` and `apps/mobile`, then `vp run i18n:check` ([14_i18n.md](docs/internals/14_i18n.md)).
- Tests: [15_testing.md](docs/internals/15_testing.md). Model-facing text (agent instructions, MCP tool descriptions): run the evals in [evals/README.md](evals/README.md).
- Frontend changes touch several surfaces (web, desktop, both mobile apps, every provider). The checklist is in [development](docs/operations/00_development.md#before-calling-frontend-work-done).
