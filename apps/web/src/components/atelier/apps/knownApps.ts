import type { AppCategory } from "@yunoo/contracts";
import { useGT } from "gt-react";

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

export function useKnownApps(): ReadonlyMap<string, KnownApp> {
  const gt = useGT();
  const apps: ReadonlyArray<KnownApp> = [
    {
      slug: "linear",
      name: "Linear",
      description: gt`Your tickets: read, create, comment`,
      categories: ["projects"],
      site: "https://linear.app",
    },
    {
      slug: "github",
      name: "GitHub",
      description: gt`Your repositories, pull requests and issues`,
      categories: ["code", "projects"],
      site: "https://github.com",
    },
    {
      slug: "jira",
      name: "Jira",
      description: gt`Your teams’ tickets`,
      categories: ["projects"],
      site: "https://www.atlassian.com/software/jira",
    },
    {
      slug: "gmail",
      name: "Gmail",
      description: gt`Read, sort and write your email`,
      categories: ["messages"],
      site: "https://mail.google.com",
    },
    {
      slug: "slack",
      name: "Slack",
      description: gt`Read and write in your channels`,
      categories: ["messages"],
      site: "https://slack.com",
    },
    {
      slug: "hubspot",
      name: "HubSpot",
      description: gt`Your contacts, companies and deals`,
      categories: ["sales", "marketing"],
      site: "https://www.hubspot.com",
    },
    {
      slug: "googledrive",
      name: "Google Drive",
      description: gt`Search, read and organize your files`,
      categories: ["docs"],
      site: "https://drive.google.com",
    },
    {
      slug: "googlecalendar",
      name: gt`Google Calendar`,
      description: gt`See when you are free, schedule meetings`,
      categories: ["calendar"],
      site: "https://calendar.google.com",
    },
    {
      slug: "notion",
      name: "Notion",
      description: gt`Search, read and write pages`,
      categories: ["docs", "projects"],
      site: "https://www.notion.com",
    },
    {
      slug: "outlook",
      name: "Outlook",
      description: gt`Read, sort and write your email`,
      categories: ["messages", "calendar"],
      site: "https://outlook.live.com",
    },
    {
      slug: "googlesheets",
      name: "Google Sheets",
      description: gt`Read and update spreadsheets`,
      categories: ["docs", "data"],
      site: "https://sheets.google.com",
    },
    {
      slug: "supabase",
      name: "Supabase",
      description: gt`Tables, queries and migrations`,
      categories: ["code", "data"],
      site: "https://supabase.com",
    },
    {
      slug: "googledocs",
      name: "Google Docs",
      description: gt`Write, comment on and summarize documents`,
      categories: ["docs"],
      site: "https://docs.google.com",
    },
    {
      slug: "airtable",
      name: "Airtable",
      description: gt`Bases, tables and records`,
      categories: ["data", "projects"],
      site: "https://www.airtable.com",
    },
    {
      slug: "asana",
      name: "Asana",
      description: gt`Projects, tasks and due dates`,
      categories: ["projects"],
      site: "https://asana.com",
    },
    {
      slug: "microsoft_teams",
      name: "Microsoft Teams",
      description: gt`Read and write in your Teams channels`,
      categories: ["messages"],
      site: "https://teams.microsoft.com",
    },
    {
      slug: "salesforce",
      name: "Salesforce",
      description: gt`Accounts, contacts and opportunities`,
      categories: ["sales"],
      site: "https://www.salesforce.com",
    },
    {
      slug: "figma",
      name: "Figma",
      description: gt`Read your files, components and styles`,
      categories: ["design"],
      site: "https://www.figma.com",
    },
    {
      slug: "twitter",
      name: "X",
      description: gt`Read and publish posts`,
      categories: ["marketing"],
      site: "https://x.com",
    },
  ];
  return new Map(apps.map((app) => [app.slug, app]));
}
