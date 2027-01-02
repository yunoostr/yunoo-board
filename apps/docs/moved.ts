// Links to a part that is no longer where it was. The server never sees what follows "#", so
// client/docs.ts sends them on.

import { HOW_YUNOO_WORKS } from "./sections.ts";

/** The parts that left /docs/bots when it was cut in five. */
const LEFT_BOTS: Readonly<Record<string, string>> = {
  "working-with-a-bot": "/bots-work#working-with-a-bot",
  "main-chat": "/bots-work#main-chat",
  "the-bouille": "/bots-work#the-bouille",
  "order-and-groups": "/bots-work#order-and-groups",
  "set-up-what-it-does": "/bots-settings",
  "merging-alone": "/bots-settings#merging-alone",
  "creating-bots": "/bots-settings#creating-bots",
  skills: "/bots-settings#skills",
  memory: "/bots-settings#memory",
  "change-its-face": "/bots-settings#change-its-face",
  automations: "/bots-automations",
  "let-the-bot-schedule-itself": "/bots-automations#let-the-bot-schedule-itself",
  limits: "/bots-automations#limits",
  "where-you-see-and-edit-them": "/bots-automations#where-you-see-and-edit-them",
  "how-a-run-goes": "/bots-automations#how-a-run-goes",
  "where-it-lives": "/bots-files",
};

/** Where a link goes now, when `route` has no part named `id`. */
export function movedTo(route: string, id: string) {
  if (route === "/bots" && Object.hasOwn(LEFT_BOTS, id)) return LEFT_BOTS[id];
  // The home address used to show the page that explains how Yunoo works.
  return route === "/" ? `/${HOW_YUNOO_WORKS}#${id}` : undefined;
}
