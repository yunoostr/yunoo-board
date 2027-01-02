import type { APIRoute } from "astro";

import { GITHUB_REPOSITORY_URL } from "../lib/site";
import { absoluteUrl, SITE_TAGLINE } from "../lib/seo";

// https://llmstxt.org: a plain index that tells AI agents which domain and links are official.
export const GET: APIRoute = () => {
  const body = `# Yunoo

> ${SITE_TAGLINE}. The bots hand work to each other, remember what they learn, and bring you the decisions. Yunoo is free and MIT-licensed. It runs on macOS, Windows, Linux or your own server, with the Claude or Codex plan you already have.

The official source is ${GITHUB_REPOSITORY_URL}.

## Official links

- [Documentation](${absoluteUrl("/docs")}): the user guide; its own index for agents is ${absoluteUrl("/docs/llms.txt")}
- [Download Yunoo](${absoluteUrl("/download")}): macOS, Windows, and Linux installers
- [Privacy](${absoluteUrl("/privacy")}): what the apps keep, send and never collect
- [Support](${absoluteUrl("/support")}): where to ask for help
- [Source code](${GITHUB_REPOSITORY_URL}): the MIT-licensed repository
- [Releases](${GITHUB_REPOSITORY_URL}/releases): release builds and changelogs
- Command line: run \`curl -fsSL ${absoluteUrl("/install.sh")} | sh\`
`;
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
};
