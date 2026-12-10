import type { APIRoute } from "astro";

import { buildYunooProjectFileJsonSchema } from "@yunoo/shared/yunooProjectFile";

export const GET: APIRoute = () =>
  new Response(`${JSON.stringify(buildYunooProjectFileJsonSchema(), null, 2)}\n`, {
    headers: { "Content-Type": "application/json" },
  });
