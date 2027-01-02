import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { defineConfig } from "blume";
import { custom, filesystem } from "blume/sources";

import { SITE_ORIGIN } from "../marketing/src/lib/siteOrigin.ts";
import { DISCORD_URL } from "../marketing/src/lib/site.ts";
import { readDesign } from "./design.ts";
import { allPages, readIndex } from "./sections.ts";

const DOCS_ROOT = NodePath.resolve(import.meta.dirname, "../../docs/user");
const README = NodePath.join(DOCS_ROOT, "README.md");
const DESIGN = NodePath.resolve(import.meta.dirname, "../web/src/new-design.css");

const loadSections = () => readIndex(NodeFS.readFileSync(README, "utf8"));

const design = readDesign(NodeFS.readFileSync(DESIGN, "utf8"));

// The page of a section. They are content pages, not files of pages/, so that Blume also gives
// them their Markdown copy and their line in the sitemap.
const sectionPages = custom({
  name: "sections",
  staged: true,
  load: async () => ({
    diagnostics: [],
    entries: loadSections().map((section) => {
      const text = section.pages
        .map((page) => `- [${page.title}](/${page.slug})\n\n  ${page.summary}\n`)
        .join("\n");
      const data = { title: section.title, description: section.summary };
      const frontmatter = Object.entries(data).map(
        ([key, value]) => `${key}: ${JSON.stringify(value)}`,
      );
      return {
        ref: `${section.route.slice(1)}.md`,
        data,
        body: { format: "md" as const, text },
        raw: `---\n${frontmatter.join("\n")}\n---\n\n${text}`,
      };
    }),
  }),
});

export default defineConfig({
  title: "Yunoo Docs",
  description: "How to install and run Yunoo, a team of AI bots on your computer.",
  logo: {
    image: { light: "/logo.svg", dark: "/logo.svg", alt: "" },
    text: "Yunoo Docs",
    href: "/docs",
  },
  github: { owner: "yunoostr", repo: "yunoo-board", dir: "apps/docs" },
  theme: {
    mode: "system",
    toggle: true,
    accent: design.text,
    background: design.panel,
    fonts: {
      display: { name: "Inter", weights: [600] },
      body: { name: "Inter", weights: [400, 500, 600] },
      mono: "jetbrains-mono",
    },
  },
  content: { sources: [filesystem({ root: DOCS_ROOT }), sectionPages] },
  navigation: {
    sidebar: loadSections().map((section) => ({
      label: section.title,
      items: allPages([section]).map((page) => `/${page.slug}`),
    })),
    actions: [{ href: "https://github.com/yunoostr/yunoo-board", label: "GitHub" }],
    cta: { href: `${SITE_ORIGIN}/download`, label: "Download" },
  },
  markdown: { code: { theme: { light: "github-light-default", dark: "github-dark-default" } } },
  feedback: false,
  footer: {
    links: [
      { label: "Website", href: SITE_ORIGIN },
      { label: "Support", href: `${SITE_ORIGIN}/support` },
      { label: "Privacy", href: `${SITE_ORIGIN}/privacy` },
    ],
    socials: { discord: DISCORD_URL },
  },
  // The search is ours: components/Search.astro, over search-parts.json.
  search: false,
  integrations: [
    {
      name: "yunoo-docs",
      hooks: {
        "astro:config:setup": ({ injectRoute, injectScript, updateConfig }) => {
          injectRoute({
            pattern: "/search-parts.json",
            entrypoint: NodePath.join(import.meta.dirname, "search-parts.json.ts"),
          });
          // The app's colors, in the stylesheet of every page.
          updateConfig({
            vite: {
              plugins: [
                {
                  name: "yunoo-design",
                  resolveId: (id) => (id === "virtual:yunoo-design.css" ? `\0${id}` : undefined),
                  load: (id) => (id === "\0virtual:yunoo-design.css" ? design.css : undefined),
                },
              ],
            },
          });
          injectScript("page-ssr", 'import "virtual:yunoo-design.css";');
        },
      },
    },
  ],
  redirects: [{ from: "/cursor", to: "/providers-grok" }],
  // apps/marketing serves the site-wide robots.txt.
  seo: { robots: false },
  // Served from apps/marketing's output at /docs, on the marketing site's origin.
  deployment: { site: SITE_ORIGIN, base: "/docs" },
});
