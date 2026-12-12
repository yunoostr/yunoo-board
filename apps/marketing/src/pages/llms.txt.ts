import type { APIRoute } from "astro";

import { GITHUB_REPOSITORY_URL } from "../lib/site";
import { absoluteUrl, SITE_TAGLINE } from "../lib/seo";

// https://llmstxt.org: a plain index that tells AI agents which domain and links are official.
export const GET: APIRoute = () => {
  const body = `# yunoo

> ${SITE_TAGLINE}. They plan, write, review and test, and only bring you the decisions. yunoo is free and MIT-licensed, and runs on your Mac, in a browser or on your phone, with the Claude Code or Codex plan you already have.

The official source is ${GITHUB_REPOSITORY_URL}.

## Official links

- [Documentation](${absoluteUrl("/docs")}): the user guide; its own index for agents is ${absoluteUrl("/docs/llms.txt")}
- [Download yunoo](${absoluteUrl("/download")}): macOS, Windows, and Linux installers
- [Source code](${GITHUB_REPOSITORY_URL}): the MIT-licensed repository
- [Releases](${GITHUB_REPOSITORY_URL}/releases): release builds and changelogs
- [npm package](https://www.npmjs.com/package/yunoo): run \`npx yunoo@latest\`
`;
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
};
