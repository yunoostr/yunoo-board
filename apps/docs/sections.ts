// The docs sections, read from the "Documentation index" of docs/user/README.md: the sidebar, the
// home page, the page of each section and the tabs of a long article all come from here.

import type { IconName } from "./icons.ts";

export const HOW_YUNOO_WORKS = "how-yunoo-works";

interface SectionCard {
  /** Its address, /docs/sections/<id>. It stays when the title changes. */
  readonly id: string;
  readonly summary: string;
  readonly icon: IconName;
}

const CARDS: Readonly<Record<string, SectionCard>> = {
  "Getting started": {
    id: "getting-started",
    summary: "Install Yunoo and open your first project.",
    icon: "rocket",
  },
  "Your team": {
    id: "your-team",
    summary: "Create bots, give them work, and answer what they ask.",
    icon: "bot",
  },
  "Everyday work": {
    id: "everyday-workflow",
    summary: "Threads, permissions, diffs and pull requests.",
    icon: "messages",
  },
  Tools: {
    id: "workspace-tools-media",
    summary: "A browser, devices and voice beside your threads.",
    icon: "window",
  },
  "Projects and settings": {
    id: "projects-automation-customization",
    summary: "Make work start itself, and fit Yunoo to your project.",
    icon: "folder",
  },
  Providers: {
    id: "providers",
    summary: "Set up the agents your bots run on.",
    icon: "chip",
  },
  Connections: {
    id: "remote-mobile-integrations",
    summary: "Use Yunoo from another computer or another agent.",
    icon: "server",
  },
  Maintenance: {
    id: "operations-monitoring-admin",
    summary: "Keep Yunoo running, updated and within limits.",
    icon: "activity",
  },
};

interface Entry {
  readonly slug: string;
  readonly title: string;
  /** One line of Markdown. */
  readonly summary: string;
}

interface ParsedPage extends Entry {
  /** The pages a long article is cut into, itself first: tabs in the top row. */
  readonly tabs: ParsedPage[];
}

/** The sections of the index, in its order. */
export function readIndex(readme: string) {
  const index = /^## Documentation index$([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(readme)?.[1];
  if (index === undefined) throw new Error('docs/user/README.md has no "Documentation index".');
  const sections: { title: string; pages: ParsedPage[] }[] = [];
  for (const line of index.split(/\r?\n/)) {
    const title = /^### (.+?)\s*$/.exec(line)?.[1];
    if (title !== undefined) {
      // The README is the page that explains how Yunoo works, and it does not list itself.
      const self = {
        slug: HOW_YUNOO_WORKS,
        title: "How Yunoo works",
        summary: "What runs where, and the words used in the app.",
        tabs: [],
      };
      sections.push({ title, pages: sections.length === 0 ? [self] : [] });
    } else if (/^\s*[-*] /.test(line)) {
      const entry = /^( {2})?- \[(.+?)\]\(\.\/([\w-]+)\.md\)\s*(?::|—|-)\s*(.+?)\s*$/.exec(line);
      const pages = sections.at(-1)?.pages;
      const list = entry?.[1] ? pages?.at(-1)?.tabs : pages;
      if (!entry?.[2] || !entry[3] || !entry[4] || !list) {
        throw new Error(`Unreadable line in the index of docs/user/README.md: ${line}`);
      }
      const page = { slug: entry[3], title: entry[2].replaceAll("`", ""), summary: entry[4] };
      list.push({ ...page, tabs: [] });
    }
  }
  for (const page of sections.flatMap((section) => section.pages)) {
    if (page.tabs.length > 0 && page.tabs[0]?.slug !== page.slug) {
      throw new Error(
        `docs/user/README.md: the first tab of "${page.title}" must be its own page.`,
      );
    }
  }
  const unknown = Object.keys(CARDS).find((title) => !sections.some((s) => s.title === title));
  if (unknown) throw new Error(`apps/docs/sections.ts: "${unknown}" left the index.`);
  return sections.map((section) => {
    const card = CARDS[section.title];
    if (!card) throw new Error(`apps/docs/sections.ts has no card for "${section.title}".`);
    if (section.pages.length === 0) {
      throw new Error(`docs/user/README.md: "${section.title}" lists no page.`);
    }
    return { ...section, ...card, route: `/sections/${card.id}` };
  });
}

export type Sections = ReturnType<typeof readIndex>;

/** Where a route is: its section, and its page when it is not the page of the section itself. */
export function placeOf(sections: Sections, route: string) {
  const isHere = (entry: Entry) => `/${entry.slug}` === route;
  for (const section of sections) {
    const page = section.pages.find((entry) => isHere(entry) || entry.tabs.some(isHere));
    if (page || section.route === route) return { section, page };
  }
  return { section: undefined, page: undefined };
}

/** Every page in reading order. The tabs of an article follow each other. */
export function allPages(sections: Sections): { slug: string; title: string; article?: string }[] {
  return sections.flatMap((section) =>
    section.pages.flatMap((page) =>
      page.tabs.length === 0
        ? [{ slug: page.slug, title: page.title }]
        : page.tabs.map((tab) => ({ slug: tab.slug, title: tab.title, article: page.title })),
    ),
  );
}
