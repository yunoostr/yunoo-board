# Text generation models

Yunoo uses an LLM for lightweight background text tasks: thread titles, branch names, commit messages, PR titles/descriptions, and voice transcript cleanup. Configure the default in **Settings → Threads → Text generation model** (overridable separately in **Settings → Source control & issues** and **Settings → Voice**).

Until you pick a model, Yunoo uses Codex with a light model. If Codex isn't installed, signed in, or has reached its limit, Yunoo uses the text generation model of another provider that is ready (Claude Haiku for Claude), starting with the thread's own provider, then your default one. OhMyPi is only used when it offers Claude Haiku 5.5 or GPT-6 Luna (its `enabledModels` setting can leave them out), since its default model can be a large one. If no provider qualifies, new worktree branches keep their temporary name.

A model you pick is never replaced this way. If it can't run, Yunoo says so and names the setting to change.

By default, a coding agent handles these tasks by starting a session per request. Adding a dedicated **text generator** API is usually much faster and cheaper.

## Add a text generator

Open **Settings → Providers → Text generators → Add generator** (stored per environment; API keys support [Secrets](./secrets.md)):

- **OpenAI** or **Anthropic**: Enter an API key.
- **OpenRouter**: Enter an OpenRouter API key to use any model it serves.
- **Custom (OpenAI-compatible)**: Enter a base URL (e.g. Ollama at `http://localhost:11434/v1` or LM Studio - `localhost` resolves on the environment's server).

Click **Test** beside a model picker to verify the key works, or **Show models** to refresh the catalog. Disabling or removing a generator falls back to the environment's default text generation model.

## Limitations

- **Review guides** always require a coding agent (Codex or Claude), not a text generator - choose one under **Settings → Source control & issues → Review guide model**.
- A [managed policy](./managed-policy.md) that restricts providers also disables text generators.
