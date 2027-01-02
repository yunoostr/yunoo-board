// The docs sections, read from the "Documentation index" of docs/user/README.md: the sidebar, the
// cards of the home page and the page of each section all come from here.

export const HOW_YUNOO_WORKS = "how-yunoo-works";

interface SectionCard {
  readonly id: string;
  readonly summary: string;
  /** The pages its home card lists, five at most: the ones a newcomer needs. */
  readonly featured: readonly string[];
  readonly tint: "sky" | "butter" | "mint" | "ice" | "blush";
  readonly wide: boolean;
  /** `dark` when the drawing has a version of its own for the dark theme. */
  readonly drawing: {
    readonly name: string;
    readonly width: number;
    readonly height: number;
    readonly dark?: true;
  };
}

// In the order of the home page.
const CARDS: Readonly<Record<string, SectionCard>> = {
  "Getting started": {
    id: "getting-started",
    summary: "Install Yunoo and open your first project.",
    featured: [HOW_YUNOO_WORKS, "install", "vps", "welcome-page", "faq"],
    tint: "sky",
    wide: false,
    drawing: { name: "getting-started", width: 236, height: 190 },
  },
  "Your team": {
    id: "your-team",
    summary: "Create bots, give them work, and answer what they ask.",
    featured: ["bots", "inbox", "automations", "design", "spaces"],
    tint: "butter",
    wide: true,
    drawing: { name: "team", width: 400, height: 262 },
  },
  "Everyday workflow": {
    id: "everyday-workflow",
    summary: "Threads, permissions, diffs and pull requests.",
    featured: ["thread-sidebar", "composer", "permission-modes", "diffs", "source-control"],
    tint: "mint",
    wide: true,
    drawing: { name: "workflow", width: 400, height: 262 },
  },
  "Workspace tools & media": {
    id: "workspace-tools-media",
    summary: "A browser, devices and voice beside your threads.",
    featured: ["browser", "devices", "voice-input", "html-renders", "snap-shot"],
    tint: "ice",
    wide: false,
    drawing: { name: "tools", width: 226, height: 190 },
  },
  Providers: {
    id: "providers",
    summary: "Set up the agents your bots run on.",
    featured: [
      "providers-claude",
      "providers-codex",
      "providers-grok",
      "providers-antigravity",
      "providers-opencode",
    ],
    tint: "blush",
    wide: false,
    drawing: { name: "providers", width: 250, height: 190, dark: true },
  },
  "Projects, automation & customization": {
    id: "projects-automation-customization",
    summary: "Make work start itself, and fit Yunoo to your project.",
    featured: ["project-settings", "multi-repo-projects", "workflows", "tools", "appearance"],
    tint: "sky",
    wide: true,
    drawing: { name: "projects", width: 400, height: 262, dark: true },
  },
  "Operations, monitoring & admin": {
    id: "operations-monitoring-admin",
    summary: "Keep Yunoo running, updated and within limits.",
    featured: ["updating", "usage", "background-service", "diagnostics", "cli"],
    tint: "ice",
    wide: true,
    drawing: { name: "operations", width: 400, height: 262 },
  },
  "Remote, mobile & integrations": {
    id: "remote-mobile-integrations",
    summary: "Use Yunoo from another computer or another agent.",
    featured: ["remote-access", "outside-agents", "secrets"],
    tint: "butter",
    wide: false,
    drawing: { name: "remote", width: 226, height: 190 },
  },
};

interface SectionPage {
  readonly slug: string;
  readonly title: string;
  /** One line of Markdown. */
  readonly summary: string;
}

/** The sections of the index, in the order of the sidebar. */
export function readIndex(readme: string) {
  const index = /^## Documentation index$([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(readme)?.[1];
  if (index === undefined) throw new Error('docs/user/README.md has no "Documentation index".');
  const sections: { title: string; pages: SectionPage[] }[] = [];
  for (const line of index.split(/\r?\n/)) {
    const title = /^### (.+?)\s*$/.exec(line)?.[1];
    if (title !== undefined) {
      // The README is the page that explains how Yunoo works, and it does not list itself.
      const self = {
        slug: HOW_YUNOO_WORKS,
        title: "How Yunoo works",
        summary: "What runs where, and the words used in the app.",
      };
      sections.push({ title, pages: sections.length === 0 ? [self] : [] });
    } else if (line.startsWith("- ")) {
      const entry = /^- \[(.+?)\]\(\.\/([\w-]+)\.md\)\s*(?::|—|-)\s*(.+?)\s*$/.exec(line);
      const section = sections.at(-1);
      if (!entry?.[1] || !entry[2] || !entry[3] || !section) {
        throw new Error(`Unreadable line in the index of docs/user/README.md: ${line}`);
      }
      section.pages.push({
        slug: entry[2],
        title: entry[1].replaceAll("`", ""),
        summary: entry[3],
      });
    }
  }
  const unknown = Object.keys(CARDS).find((title) => !sections.some((s) => s.title === title));
  if (unknown) throw new Error(`apps/docs/sections.ts: "${unknown}" left the index.`);
  return sections.map((section) => {
    const card = CARDS[section.title];
    if (!card) throw new Error(`apps/docs/sections.ts has no card for "${section.title}".`);
    return { ...section, ...card, route: `/sections/${card.id}` };
  });
}

/** The same sections in the order of the home page, with the pages each card lists. */
export function homeCards(readme: string) {
  const sections = readIndex(readme);
  return Object.values(CARDS).flatMap((card) =>
    sections
      .filter((section) => section.id === card.id)
      .map((section) => ({
        ...section,
        links: card.featured.map((slug) => {
          const page = section.pages.find((entry) => entry.slug === slug);
          if (!page) throw new Error(`apps/docs/sections.ts: "${slug}" left "${section.title}".`);
          return page;
        }),
      })),
  );
}
