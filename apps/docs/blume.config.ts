import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { defineConfig } from "blume";
import { custom, filesystem } from "blume/sources";

import { SITE_ORIGIN } from "../marketing/src/lib/siteOrigin.ts";
import { DISCORD_URL } from "../marketing/src/lib/site.ts";
import { readIndex } from "./sections.ts";

const DOCS_ROOT = NodePath.resolve(import.meta.dirname, "../../docs/user");
const README = NodePath.join(DOCS_ROOT, "README.md");

const loadSections = () => readIndex(NodeFS.readFileSync(README, "utf8"));

// "See all" on a home card opens the page of its section. They are content pages, not files of
// pages/, so that Blume also gives them their Markdown copy and their line in the sitemap.
const sectionPages = custom({
  name: "sections",
  staged: true,
  load: async () => ({
    diagnostics: [],
    entries: loadSections().map((section) => {
      const text = section.pages
        .map((page) => `- [${page.title}](/${page.slug})\n\n  ${page.summary}\n`)
        .join("\n");
      // The pages themselves are what a search should find, not the list that names them.
      const data = {
        title: section.title,
        description: section.summary,
        search: { exclude: true },
      };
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
    accent: { light: "#3D5BD9", dark: "#A9C0FF" },
    background: { light: "#F5F7FC", dark: "#10152C" },
    fonts: {
      display: { name: "Gabarito", weights: [700] },
      body: { name: "Inter", weights: [400, 500, 600, 700] },
      mono: "jetbrains-mono",
    },
  },
  content: { sources: [filesystem({ root: DOCS_ROOT }), sectionPages] },
  navigation: {
    sidebar: loadSections().map(({ title, pages }) => ({
      label: title,
      items: pages.map((page) => `/${page.slug}`),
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
  search: {
    popular: [
      { href: "/install", label: "Install Yunoo" },
      { href: "/bots", label: "Bots" },
      { href: "/inbox", label: "Inbox" },
      { href: "/vps", label: "Install Yunoo on a VPS" },
    ],
  },
  redirects: [{ from: "/cursor", to: "/providers-grok" }],
  // apps/marketing serves the site-wide robots.txt.
  seo: { robots: false },
  // Served from apps/marketing's output at /docs, on the marketing site's origin.
  deployment: { site: SITE_ORIGIN, base: "/docs" },
});
