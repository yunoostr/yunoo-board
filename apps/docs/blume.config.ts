import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { defineConfig } from "blume";

import { SITE_ORIGIN } from "../marketing/src/lib/siteOrigin.ts";

const DOCS_ROOT = NodePath.resolve(import.meta.dirname, "../../docs/user");

// The sidebar follows the "Documentation index" section of README.md.
function sidebarFromReadme() {
  const readme = NodeFS.readFileSync(NodePath.join(DOCS_ROOT, "README.md"), "utf8");
  const groups: { label: string; items: string[] }[] = [];
  let inIndex = false;
  for (const rawLine of readme.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (/^##\s+Documentation index$/i.test(line)) {
      inIndex = true;
      continue;
    }
    if (!inIndex) continue;
    if (/^##\s/.test(line)) break;
    const heading = /^###\s+(.+)$/.exec(line);
    if (heading?.[1]) {
      groups.push({ label: heading[1], items: [] });
      continue;
    }
    const slug = /^-\s+\[[^\]]+\]\(\.\/([^)#]+)\.md/.exec(line)?.[1];
    if (slug) groups.at(-1)?.items.push(`/${slug}`);
  }
  return ["/", ...groups];
}

export default defineConfig({
  title: "Yunoo Docs",
  description: "How to install and run Yunoo, a team of coding bots with names, jobs and skills.",
  // The Pastille alone, with "Yunoo" as its alt text: no wordmark.
  logo: {
    image: { light: "/logo.svg", dark: "/logo.svg", alt: "Yunoo" },
    text: "",
    href: SITE_ORIGIN,
  },
  github: { owner: "yunoostr", repo: "yunoo-board", dir: "apps/docs" },
  theme: { mode: "dark", toggle: false },
  content: { root: DOCS_ROOT },
  navigation: {
    sidebar: sidebarFromReadme(),
    actions: [{ href: "https://github.com/yunoostr/yunoo-board", label: "GitHub" }],
    cta: { href: `${SITE_ORIGIN}/download`, label: "Download" },
  },
  feedback: false,
  redirects: [{ from: "/cursor", to: "/providers-grok" }],
  // apps/marketing serves the site-wide robots.txt.
  seo: { robots: false },
  // Served from apps/marketing's output at /docs, on the marketing site's origin.
  deployment: { ...(SITE_ORIGIN === undefined ? {} : { site: SITE_ORIGIN }), base: "/docs" },
});
