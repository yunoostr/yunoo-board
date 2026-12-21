# Data Yunoo sends and diagnostics

Yunoo sends no product usage data and creates no anonymous install ID. It contacts no server for analytics. Prompts, responses, file contents, and credentials go from your machine to the provider you chose, and nowhere else.

## What still leaves your machine

- **Provider traffic**: Each agent CLI talks to its own provider. Yunoo does not proxy it.
- **Model list**: The server fetches a JSON file of known models from `raw.githubusercontent.com/yunoostr/yunoo-board` and falls back to the bundled copy when it cannot. The request carries no identifier.
- **Model prices**: The server downloads the LiteLLM price list (`model_prices_and_context_window.json` from `raw.githubusercontent.com/BerriAI/litellm`, or `api.github.com` as a fallback) to estimate usage costs, and caches it for 24 hours. The request carries no identifier.
- **Provider update checks**: With **Settings → Maintenance → Updates** on, the server asks each provider's package registry whether its CLI is behind. The server never checks for a new Yunoo.
- **Update checks**: The desktop app asks GitHub for a new version 30 seconds after launch and every 4 hours. It contacts `github.com` (the release feed `/yunoostr/yunoo-board/releases.atom` and the update manifest `latest-mac.yml`, `latest.yml` or `latest-linux.yml` of the latest release) and, to download the update, `release-assets.githubusercontent.com`. On Windows the download also fetches the `.exe.blockmap` of the new installer, then only the changed byte ranges of the new installer; the first differential update also fetches the `.exe.blockmap` of the installed version, because the app keeps no copy of it yet (later ones reuse the `current.blockmap` in its update cache); an AppImage reads the block map built into the new AppImage, then its changed byte ranges. Each request is a plain `GET` with `User-Agent: electron-builder`, `Cache-Control: no-cache` and an `Accept` header, plus the usual connection data GitHub sees (your IP address). It carries no install ID, no version and no account. **Settings → About → Updates → Check for updates automatically** turns the periodic checks off; **Check for Updates** still asks on demand. The `yunoo` command and the server check only when you run `yunoo update` or click **Update server**.

## Export diagnostics to your own OpenTelemetry receiver

Open **Settings → Maintenance → Diagnostics** (per environment) and enter OTLP HTTP endpoints (e.g. `http://localhost:4318/v1/traces`), save, and restart the server. Use **Test** to verify connectivity.

`YUNOO_OTLP_*_URL` and standard `OTEL_EXPORTER_OTLP_*` env vars override saved settings (use `YUNOO_OTLP_HEADERS` / `YUNOO_OTLP_PROTOCOL=http/protobuf` or the standard `OTEL_EXPORTER_OTLP_*` equivalents for auth and protobuf). Saved endpoints are sent without headers (neither `YUNOO_OTLP_HEADERS` nor `OTEL_EXPORTER_OTLP_*HEADERS`). For a collector that needs auth headers, set its endpoint with `YUNOO_OTLP_*_URL` plus `YUNOO_OTLP_HEADERS`, or with `OTEL_EXPORTER_OTLP_ENDPOINT` / `OTEL_EXPORTER_OTLP_<SIGNAL>_ENDPOINT` plus the matching `OTEL_EXPORTER_OTLP_[<SIGNAL>_]HEADERS`.
