# Triage an issue

Let your own coding agent investigate a yunoo problem - reading local logs/state, inspecting the source for your installed version, checking known issues, and helping draft a GitHub issue. The agent always asks before applying fixes or posting anything.

## In the app

Open the command palette (`Cmd/Ctrl+K`) and run **Triage an issue**. A no-project thread opens on the active machine with the triage playbook attached - pick any provider, describe the problem, and send.

## In a terminal

Run `yunoo triage`. With one supported agent installed it starts that agent; with several it asks which one, or you can pass `--agent claude`, `--agent codex` or `--agent antigravity`. `--model <model>` is handed to the agent's CLI. With none installed, it prints the path of the playbook so you can paste it into any agent.

Antigravity here means the standalone `agy` on `PATH` with its own sign-in; yunoo's managed ACP runtime does not include the terminal CLI.
