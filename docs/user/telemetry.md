# Data yunoo sends and diagnostics

yunoo sends no product usage data and creates no anonymous install ID. It does not contact T3 Tools servers for analytics or updates. Prompts, responses, file contents, and credentials go from your machine to the provider you chose, and nowhere else.

## What still leaves your machine

- **Provider traffic**: Each agent CLI talks to its own provider. yunoo does not proxy it.
- **Model list**: The server fetches a JSON file of known models from `raw.githubusercontent.com/pingdotgg/t3code` and falls back to the bundled copy when it cannot. The request carries no identifier.
- **Provider update checks**: With **Settings → Maintenance → Updates** on, the server asks each provider's package registry whether its CLI is behind. It never checks for a new yunoo.

## Export diagnostics to your own OpenTelemetry receiver

Open **Settings → Maintenance → Diagnostics** (per environment) and enter OTLP HTTP endpoints (e.g. `http://localhost:4318/v1/traces`), save, and restart the server. Use **Test** to verify connectivity.

`YUNOO_OTLP_*_URL` and standard `OTEL_EXPORTER_OTLP_*` env vars override saved settings (use `YUNOO_OTLP_HEADERS` / `YUNOO_OTLP_PROTOCOL=http/protobuf` or the standard `OTEL_EXPORTER_OTLP_*` equivalents for auth and protobuf). Saved endpoints are sent without headers (neither `YUNOO_OTLP_HEADERS` nor `OTEL_EXPORTER_OTLP_*HEADERS`). For a collector that needs auth headers, set its endpoint with `YUNOO_OTLP_*_URL` plus `YUNOO_OTLP_HEADERS`, or with `OTEL_EXPORTER_OTLP_ENDPOINT` / `OTEL_EXPORTER_OTLP_<SIGNAL>_ENDPOINT` plus the matching `OTEL_EXPORTER_OTLP_[<SIGNAL>_]HEADERS`.
