import {
  type AppAccount,
  BotId,
  type CatalogApp,
  type IssueTrackerConnectionList,
  type SourceControlDiscoveryResult,
} from "@yunoo/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  atelierApps,
  filterOwnApps,
  searchApps,
  usedBy,
  yunooConnections,
} from "./atelierApps.logic";
import type { KnownApp } from "./knownApps";

const lea = BotId.make("lea");
const hugo = BotId.make("hugo");

const listed = (slug: string, name = slug, description = ""): CatalogApp => ({
  slug,
  name,
  description,
  categories: [],
});
const account = (
  app: string,
  status: AppAccount["status"],
  ...botIds: ReadonlyArray<BotId>
): AppAccount => ({
  id: `${app}-${status}`,
  app,
  status,
  label: null,
  connectedAt: "2026-12-04T09:00:00.000Z",
  bots: botIds.map((id) => ({ id, access: "read" })),
});
const known = new Map<string, KnownApp>([
  [
    "googlecalendar",
    {
      slug: "googlecalendar",
      name: "Google Agenda",
      description: "Poser des réunions",
      categories: ["calendar"],
      site: "https://calendar.google.com",
    },
  ],
]);
const build = (input: Partial<Parameters<typeof atelierApps>[0]>) =>
  atelierApps({ catalog: [], accounts: [], yunoo: new Map(), known, ...input });
const slugs = (apps: ReadonlyArray<{ readonly slug: string }>) => apps.map((app) => app.slug);

describe("atelierApps", () => {
  it("shows an app once, with the worst of its accounts and every bot that has one", () => {
    const { own, others } = build({
      catalog: [listed("gmail"), listed("notion")],
      accounts: [account("gmail", "connected", lea, hugo), account("gmail", "expired", hugo)],
    });
    expect(own).toHaveLength(1);
    expect(own[0]?.connection).toEqual({
      state: "expired",
      accounts: 2,
      bots: [lea, hugo],
      lost: ["gmail-expired"],
    });
    expect(slugs(others)).not.toContain("gmail");
    expect(slugs(others)).toContain("notion");
  });

  it("keeps a connected app the catalog does not have", () => {
    expect(slugs(build({ accounts: [account("retired", "connected")] }).own)).toEqual(["retired"]);
  });

  it("offers only the popular apps Composio has, and the best known ones without it", () => {
    expect(slugs(build({ catalog: [listed("tiny"), listed("notion")] }).others)).toEqual([
      "linear",
      "github",
      "jira",
      "notion",
      "tiny",
    ]);
    expect(slugs(build({}).others)).toContain("googlecalendar");
  });

  it("knows before the catalog is read that X takes an app of one's own, and then believes it", () => {
    const needs = (catalog: ReadonlyArray<CatalogApp>) =>
      build({ catalog }).others.find((app) => app.slug === "twitter")?.needsOwnApp;
    expect(needs([])).toBe(true);
    expect(needs([{ ...listed("twitter"), ownApp: true }])).toBe(true);
    expect(needs([listed("twitter")])).toBe(false);
  });

  it("tells the apps of a bot, and those given to none", () => {
    const { own } = build({
      accounts: [account("gmail", "connected", lea), account("slack", "expired")],
      yunoo: new Map([["linear", { state: "connected", accounts: 1, bots: "all", lost: [] }]]),
    });
    expect(slugs(own.filter((app) => usedBy(app, hugo)))).toEqual(["linear"]);
    const filter = { given: false, unused: false, reconnect: false };
    expect(slugs(filterOwnApps(own, { ...filter, given: true }))).toEqual(["linear", "gmail"]);
    expect(slugs(filterOwnApps(own, { ...filter, unused: true }))).toEqual(["slack"]);
    expect(slugs(filterOwnApps(own, { ...filter, reconnect: true }))).toEqual(["slack"]);
  });
});

describe("searchApps", () => {
  const { others } = build({
    catalog: [
      listed("mailer", "Mailer", "Works with Notion"),
      listed("notion", "Notion"),
      listed("super", "Super Notion"),
      listed("googlecalendar", "Google Calendar", "Schedule meetings"),
    ],
  });

  it("puts a name that starts with the search first, then the other names, then descriptions", () => {
    expect(slugs(searchApps(others, " notion "))).toEqual(["notion", "super", "mailer"]);
  });

  it("finds an app without its accents, and by Composio's English words", () => {
    expect(slugs(searchApps(others, "REUNIONS"))).toEqual(["googlecalendar"]);
    expect(slugs(searchApps(others, "meetings calendar"))).toEqual(["googlecalendar"]);
  });
});

describe("yunooConnections", () => {
  const tracker = (name: "linear" | "jira", connected: boolean, who: string | null) =>
    ({ tracker: name, connected, account: who }) as IssueTrackerConnectionList["trackers"][number];
  const github = (status: string, auth: string) =>
    ({
      sourceControlProviders: [{ kind: "github", status, auth: { status: auth } }],
    }) as unknown as SourceControlDiscoveryResult;

  it("counts the workspaces, and does not call lost a sign-in it could not check", () => {
    const connections = yunooConnections({
      trackers: {
        trackers: [tracker("linear", true, "Lea"), tracker("jira", false, null)],
        accounts: [tracker("linear", true, null)],
        bindings: {},
      },
      hosts: github("available", "authenticated"),
    });
    expect(connections.get("linear")).toEqual({
      state: "unchecked",
      accounts: 2,
      bots: "all",
      lost: [],
    });
    expect(connections.has("jira")).toBe(false);
    expect(connections.get("github")?.state).toBe("connected");
  });

  it.each([
    ["available", "unauthenticated"],
    ["missing", "unknown"],
  ])("does not show GitHub as connected when it is %s and %s", (status, auth) => {
    expect(yunooConnections({ trackers: null, hosts: github(status, auth) }).size).toBe(0);
  });
});
