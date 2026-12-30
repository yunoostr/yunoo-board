export type RailPage =
  | "threads"
  | "inbox"
  | "issues"
  | "atelier"
  | "automations"
  | "pull-requests"
  | "team"
  | "usage"
  | "settings";

// The first path segment of every page that has its own icon. Everything else is a thread, or a
// way to start one.
const PAGE_BY_SEGMENT: Readonly<Record<string, RailPage>> = {
  inbox: "inbox",
  issues: "issues",
  "yunoo-issues": "issues",
  atelier: "atelier",
  automations: "automations",
  workflows: "automations",
  "pull-requests": "pull-requests",
  bots: "team",
  usage: "usage",
  settings: "settings",
};

/** The icon that stands for the open page. */
export function railPageOf(pathname: string): RailPage {
  // A bot's own address opens its main chat, and its profile opens from there.
  if (/^\/bots\/[^/]+\/[^/]+/.test(pathname)) return "threads";
  // A bot in the making opens from the list of bots, and becomes one of them.
  if (pathname === "/bots/new") return "threads";
  const segment = pathname.split("/")[1] ?? "";
  return Object.hasOwn(PAGE_BY_SEGMENT, segment) ? PAGE_BY_SEGMENT[segment]! : "threads";
}
