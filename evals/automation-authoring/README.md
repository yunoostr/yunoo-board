# Automation authoring

Checks that a bot asked for an automation in plain words prepares the right one with
`yunoo_automations`, and leaves it alone when something else was asked. Run it when the tool's
description, its formats or its refusals change
([`toolkits/automations`](../../apps/server/src/mcp/toolkits/automations/),
[`automationFormats.ts`](../../apps/server/src/automations/automationFormats.ts)).

The model gets a bot's instructions, the tool as it is advertised and `schedule_task`. Its calls
reach the real tool, on a throwaway database and a fake tracker. The grader reads what is left
there: the start, the steps, their links and the try. Nothing is written on a real service.

No run has been recorded yet.

## Run

```sh
cd evals
pnpm automation-authoring --out runs/baseline
pnpm automation-authoring --out runs/shorter --baseline runs/baseline/results.ndjson
```

- Models go through the CLIProxyAPI provider in `~/.codex/config.toml`. Default models:
  `gpt-6.1-terra` and `gpt-6-luna`. Pass `--model` once per model to change them.
- Flags: `--case <id>` (repeatable), `--samples <n>` (per wording, default 2), `--reasoning <level>`
  (default `low`), `--baseline <results.ndjson>`.
- `conversations.json` holds every call and answer, `summary.md` every problem found.
- Cost: proxy quota only. `summary.md` counts the tokens. Start with one case and one sample.

## Add a case

Add an entry to `cases.ts`: the request in several wordings, and a check of what the conversation
left. Add to `run.test.ts` a scripted model that passes it and one that fails it.
