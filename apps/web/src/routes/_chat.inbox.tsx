import { createFileRoute } from "@tanstack/react-router";

import { InboxPage } from "../components/inbox/InboxPage";

const PARAM_MAX = 200;
const param = (value: unknown) =>
  typeof value === "string" && value !== "" ? value.slice(0, PARAM_MAX) : undefined;

export const Route = createFileRoute("/_chat/inbox")({
  // The request a link opens, on its machine: an automation's row answers there.
  validateSearch: (
    raw: Record<string, unknown>,
  ): { env?: string | undefined; item?: string | undefined } => ({
    env: param(raw.env),
    item: param(raw.item),
  }),
  component: InboxPage,
});
