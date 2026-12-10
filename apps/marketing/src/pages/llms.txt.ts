import type { APIRoute } from "astro";

import { ANDROID_PLAY_STORE_URL, GITHUB_REPOSITORY_URL, IOS_APP_STORE_URL } from "../lib/site";
import { absoluteUrl, SITE_TAGLINE } from "../lib/seo";

// https://llmstxt.org: a plain index that tells AI agents which domain and links are official.
export const GET: APIRoute = () => {
  const body = `# yunoo

> ${SITE_TAGLINE}. yunoo is free and MIT-licensed. It runs Claude Code, Codex, Grok Build, Muse Code, OpenCode, Antigravity, and other coding agents from one desktop, web, and mobile app.

The official source is ${GITHUB_REPOSITORY_URL}.

## Official links

- [Documentation](${absoluteUrl("/docs")}): the user guide; its own index for agents is ${absoluteUrl("/docs/llms.txt")}
- [Download yunoo](${absoluteUrl("/download")}): macOS, Windows, and Linux installers
- [Source code](${GITHUB_REPOSITORY_URL}): the MIT-licensed repository
- [Releases](${GITHUB_REPOSITORY_URL}/releases): release builds and changelogs
- [npm package](https://www.npmjs.com/package/yunoo): run \`npx yunoo@latest\`
- [iOS app](${IOS_APP_STORE_URL})
- [Android app](${ANDROID_PLAY_STORE_URL})
`;
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
};
