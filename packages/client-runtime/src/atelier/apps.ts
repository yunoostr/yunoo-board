import type {
  AppAccount,
  AppCategory,
  BotId,
  CatalogApp,
  IssueTrackerConnectionList,
  SourceControlDiscoveryResult,
} from "@yunoo/contracts";

/** An app the Atelier names and describes itself, in the person's language. */
export interface KnownApp {
  readonly slug: string;
  readonly name: string;
  readonly description: string;
  readonly categories: ReadonlyArray<AppCategory>;
  readonly site: string;
}

/** The services Yunoo connects itself, without Composio: every bot has them. */
export const YUNOO_APPS = ["linear", "github", "jira"] as const;
export type YunooApp = (typeof YUNOO_APPS)[number];

/**
 * Where someone creates an app of their own, for the providers that ask for one: Composio has none
 * of its own there. Its catalog says so too, later than the page shows.
 */
export const DEVELOPER_PORTALS: ReadonlyMap<string, string> = new Map([
  ["twitter", "https://console.x.com"],
]);

/** Shown first among the popular apps, before Composio's own ranking and without it. */
export const POPULAR_APPS: ReadonlyArray<string> = [
  "googlecalendar",
  "notion",
  "outlook",
  "googlesheets",
  "supabase",
  "googledocs",
  "airtable",
  "asana",
  "microsoft_teams",
  "salesforce",
  "figma",
  "twitter",
  "gmail",
  "slack",
  "googledrive",
  "hubspot",
];

export interface AppConnection {
  /**
   * `expired` once one of its accounts asks for a new sign-in; `stopped` when none works any more;
   * `unchecked` when a saved sign-in was refused or its service did not answer.
   */
  readonly state: "connected" | "expired" | "stopped" | "unchecked";
  readonly accounts: number;
  readonly bots: ReadonlyArray<BotId> | "all";
  /** Its accounts that ask for a new sign-in, or that stopped. */
  readonly lost: ReadonlyArray<string>;
  /** No bot can use it for now, whatever its accounts. */
  readonly paused?: AppsPaused;
}

/** Why nothing goes through Composio: its plan has no calls left, or it refuses the key. */
export type AppsPaused = "plan" | "key";

export interface AtelierApp {
  readonly slug: string;
  readonly name: string;
  readonly description: string;
  readonly categories: ReadonlyArray<string>;
  /** Connected by Yunoo itself, in its settings. */
  readonly yunoo: YunooApp | null;
  readonly needsOwnApp: boolean;
  /** Yunoo cannot connect it: it takes an API key, or needs no account. */
  readonly noSignIn: boolean;
  readonly darkLogo: boolean;
  /** Its own website, for an app the Atelier knows. */
  readonly site: string | null;
  /** Null for an app that is not connected here. */
  readonly connection: AppConnection | null;
  /** Its name and description, as the search compares them. */
  readonly searchName: string;
  readonly searchText: string;
}

/** Without accents or case: "Réunions" and "reunions" are the same search. */
export const folded = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

const accountsConnection = (
  accounts: ReadonlyArray<AppAccount>,
  paused: AppsPaused | null,
): AppConnection => ({
  ...(paused === null ? {} : { paused }),
  state: accounts.some((account) => account.status === "expired")
    ? "expired"
    : accounts.some((account) => account.status === "connected")
      ? "connected"
      : "stopped",
  accounts: accounts.length,
  bots: [...new Set(accounts.flatMap((account) => account.bots.map((bot) => bot.id)))],
  lost: accounts.filter((account) => account.status !== "connected").map((account) => account.id),
});

/** The accounts of the services Yunoo connects itself, as its settings know them. */
export function yunooConnections(input: {
  readonly trackers: IssueTrackerConnectionList | null;
  readonly hosts: SourceControlDiscoveryResult | null;
}): ReadonlyMap<YunooApp, AppConnection> {
  const connections = new Map<YunooApp, AppConnection>();
  for (const tracker of ["linear", "jira"] as const) {
    const saved = [...(input.trackers?.trackers ?? []), ...(input.trackers?.accounts ?? [])].filter(
      (each) => each.tracker === tracker && each.connected,
    );
    if (saved.length === 0) continue;
    connections.set(tracker, {
      state: saved.every((each) => each.account !== null) ? "connected" : "unchecked",
      accounts: saved.length,
      bots: "all",
      lost: [],
    });
  }
  const github = input.hosts?.sourceControlProviders.find((each) => each.kind === "github");
  if (github?.status === "available" && github.auth.status !== "unauthenticated") {
    connections.set("github", {
      state: github.auth.status === "authenticated" ? "connected" : "unchecked",
      accounts: 1,
      bots: "all",
      lost: [],
    });
  }
  return connections;
}

/**
 * Every app to show, each once: the connected ones first (Yunoo's own, then by popularity), then
 * the others by popularity.
 */
export function atelierApps(input: {
  readonly catalog: ReadonlyArray<CatalogApp>;
  readonly accounts: ReadonlyArray<AppAccount>;
  readonly yunoo: ReadonlyMap<YunooApp, AppConnection>;
  readonly known: ReadonlyMap<string, KnownApp>;
  readonly paused?: AppsPaused | null;
}): { readonly own: ReadonlyArray<AtelierApp>; readonly others: ReadonlyArray<AtelierApp> } {
  const inCatalog = new Map(input.catalog.map((app) => [app.slug, app]));
  const accounts = new Map<string, Array<AppAccount>>();
  for (const account of input.accounts) {
    const same = accounts.get(account.app);
    if (same === undefined) accounts.set(account.app, [account]);
    else same.push(account);
  }
  const app = (slug: string): AtelierApp => {
    const known = input.known.get(slug);
    const listed = inCatalog.get(slug);
    const yunoo = YUNOO_APPS.find((each) => each === slug) ?? null;
    const connected = accounts.get(slug);
    const name = known?.name ?? listed?.name ?? slug;
    const description = known?.description ?? listed?.description ?? "";
    return {
      slug,
      name,
      description,
      categories: known?.categories ?? listed?.categories ?? [],
      yunoo,
      // Known before the catalog is read, so that the page does not move once it is.
      needsOwnApp: listed === undefined ? DEVELOPER_PORTALS.has(slug) : listed.ownApp === true,
      noSignIn: listed?.noSignIn === true,
      darkLogo: listed?.darkLogo === true,
      site: known?.site ?? null,
      connection:
        yunoo !== null
          ? (input.yunoo.get(yunoo) ?? null)
          : connected === undefined
            ? null
            : accountsConnection(connected, input.paused ?? null),
      searchName: folded(name),
      // An app the Atelier describes in another language is still found by Composio's words.
      searchText: folded(
        `${name} ${description} ${listed?.name ?? ""} ${listed?.description ?? ""}`,
      ),
    };
  };
  const slugs = new Set([
    ...YUNOO_APPS,
    ...POPULAR_APPS.filter((slug) => input.catalog.length === 0 || inCatalog.has(slug)),
    ...inCatalog.keys(),
    // Connected, but no longer in the catalog, or the catalog cannot be read.
    ...accounts.keys(),
  ]);
  const all = [...slugs].map(app);
  return {
    own: all.filter((each) => each.connection !== null),
    others: all.filter((each) => each.connection === null),
  };
}

/** The apps whose name or description holds every word, those with it in their name first. */
export function searchApps(
  apps: ReadonlyArray<AtelierApp>,
  search: string,
): ReadonlyArray<AtelierApp> {
  const query = folded(search.trim());
  if (query === "") return apps;
  const words = query.split(/\s+/);
  const ranks: [Array<AtelierApp>, Array<AtelierApp>, Array<AtelierApp>] = [[], [], []];
  for (const app of apps) {
    if (!words.every((word) => app.searchText.includes(word))) continue;
    ranks[app.searchName.startsWith(query) ? 0 : app.searchName.includes(query) ? 1 : 2].push(app);
  }
  return ranks.flat();
}

export const inCategory = (apps: ReadonlyArray<AtelierApp>, category: AppCategory) =>
  apps.filter((app) => app.categories.includes(category));

/** The other apps of its first category, in the order given. */
export const relatedApps = (apps: ReadonlyArray<AtelierApp>, app: AtelierApp) =>
  apps.filter(
    (each) =>
      each.slug !== app.slug &&
      app.categories[0] !== undefined &&
      each.categories.includes(app.categories[0]),
  );

/** The connected apps nothing goes through for now; the lost ones ask for more than waiting. */
export const pausedApps = (apps: ReadonlyArray<AtelierApp>) =>
  apps.filter(
    (app) => app.connection?.paused !== undefined && app.connection.state === "connected",
  );

const toReconnect = (app: AtelierApp) =>
  app.connection !== null && app.connection.state !== "connected";

export const usedBy = (app: AtelierApp, botId: BotId) =>
  app.connection !== null && (app.connection.bots === "all" || app.connection.bots.includes(botId));

/** Both or neither of `given` and `unused` keep every app; `reconnect` keeps those that need it. */
export const filterOwnApps = (
  apps: ReadonlyArray<AtelierApp>,
  filter: { readonly given: boolean; readonly unused: boolean; readonly reconnect: boolean },
) =>
  apps.filter(
    (app) =>
      (!filter.reconnect || toReconnect(app)) &&
      (filter.given === filter.unused ||
        filter.given ===
          (app.connection !== null &&
            (app.connection.bots === "all" || app.connection.bots.length > 0))),
  );

/** "2,600 and more" for 2,643 apps: the catalog moves every day. */
export const roundedCount = (count: number) =>
  count < 100 ? count : Math.floor(count / 100) * 100;
