import { createFileRoute } from "@tanstack/react-router";

import { InboxView } from "../components/new-design/inbox/InboxView";

const PARAM_MAX = 1000;
// Never cut: half an id names no request, and the page would say that it was handled.
const param = (value: unknown) =>
  typeof value === "string" && value !== "" && value.length <= PARAM_MAX ? value : undefined;

export const Route = createFileRoute("/_chat/inbox")({
  // The request a link opens, on its machine: an automation's row answers there.
  validateSearch: (
    raw: Record<string, unknown>,
  ): { env?: string | undefined; item?: string | undefined } => ({
    env: param(raw.env),
    item: param(raw.item),
  }),
  component: InboxView,
});
