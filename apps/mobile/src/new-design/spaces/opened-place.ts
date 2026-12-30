import { AutomationId, BotId, EnvironmentId, InboxItemId, ThreadId } from "@yunoo/contracts";
import * as Schema from "effect/Schema";

/** What the open page is about, when that is in a space. */
export type OpenedPlace =
  | {
      readonly kind: "thread";
      readonly environmentId: EnvironmentId;
      readonly threadId: ThreadId;
    }
  | { readonly kind: "bot"; readonly environmentId: EnvironmentId; readonly botId: BotId }
  | { readonly kind: "inbox"; readonly environmentId: EnvironmentId; readonly itemId: InboxItemId }
  | {
      readonly kind: "automation";
      readonly environmentId: EnvironmentId;
      readonly automationId: AutomationId;
    };

const isThread = Schema.is(Schema.Struct({ environmentId: EnvironmentId, threadId: ThreadId }));
const isBot = Schema.is(Schema.Struct({ environmentId: EnvironmentId, botId: BotId }));
const isInboxItem = Schema.is(Schema.Struct({ environmentId: EnvironmentId, itemId: InboxItemId }));
const isAutomation = Schema.is(
  Schema.Struct({ environmentId: EnvironmentId, automationId: AutomationId }),
);

interface Route {
  readonly key?: string | undefined;
  readonly name: string;
  readonly params?: object | undefined;
}

function placeOf({ name, params }: Route): OpenedPlace | null {
  switch (name) {
    case "Thread":
      return isThread(params)
        ? { kind: "thread", environmentId: params.environmentId, threadId: params.threadId }
        : null;
    case "Bot":
      return isBot(params)
        ? { kind: "bot", environmentId: params.environmentId, botId: params.botId }
        : null;
    case "InboxItem":
      return isInboxItem(params)
        ? { kind: "inbox", environmentId: params.environmentId, itemId: params.itemId }
        : null;
    case "Automation":
    case "AutomationRun":
      return isAutomation(params)
        ? {
            kind: "automation",
            environmentId: params.environmentId,
            automationId: params.automationId,
          }
        : null;
    default:
      return null;
  }
}

/**
 * The page on top that is in a space: a sheet or a list over it says nothing of where it is. The
 * key changes with the page, and stays while something else covers it.
 */
export function openedPlace(
  routes: ReadonlyArray<Route>,
): { readonly key: string; readonly place: OpenedPlace } | null {
  for (const route of [...routes].reverse()) {
    const place = placeOf(route);
    if (place !== null) return { key: JSON.stringify([route.key, place]), place };
  }
  return null;
}
