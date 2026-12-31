/**
 * The cards of a bot's chat that lead to the pages it opened in the browser: one for each page in a
 * turn. What was written last is kept in memory only: after a restart a card may be written again,
 * which changes nothing on screen.
 */
import type { PreviewAutomationStatus, RunId, ThreadId } from "@yunoo/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ShownCards from "../orchestration-v2/ShownCards.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";

type Page = Pick<PreviewAutomationStatus, "tabId" | "url" | "title" | "loadError">;

export class PreviewCards extends Context.Service<
  PreviewCards,
  {
    /** The agent of a thread brought a tab to a page. Nothing is written for a thread without a bot. */
    readonly opened: (threadId: ThreadId, page: Page) => Effect.Effect<void>;
  }
>()("yunoo/preview/PreviewCards") {}

const LONGEST_URL = 4096;
const LONGEST_NAME = 200;
/** The tabs whose last card is known: past it, the oldest is forgotten. */
const KEPT_TABS = 500;

/**
 * The page an address leads to: a place in a page is not another one, unless its address is how a
 * site tells its pages apart. Null for what no card can lead to.
 */
export function pageAddress(address: string | null): URL | null {
  if (address === null || address.length > LONGEST_URL) return null;
  const url = URL.parse(address);
  if (url === null || (url.protocol !== "http:" && url.protocol !== "https:")) return null;
  // A name and a password belong in no chat.
  url.username = "";
  url.password = "";
  if (!/^#!?\//.test(url.hash)) url.hash = "";
  return url;
}

const make = Effect.gen(function* () {
  const cards = yield* ShownCards.ShownCards;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  /** The card of the page each tab is on, by thread and tab. */
  const tabs = new Map<
    string,
    { readonly runId: RunId; readonly url: string; readonly name: string }
  >();

  return PreviewCards.of({
    opened: Effect.fn("PreviewCards.opened")(
      function* (threadId, { tabId, url: address, title, loadError }) {
        if (tabId === null) return;
        const shell = yield* threads.getThreadShell(threadId);
        const runId = shell?.activeRunId ?? shell?.latestRunId ?? null;
        if (shell?.botId === undefined || runId === null) return;
        const tab = `${threadId}:${tabId}`;
        const before = tabs.get(tab);
        const page = pageAddress(address);
        const url = page?.href ?? null;
        const write = (
          card: { readonly runId: RunId; readonly url: string; readonly name: string },
          isInTab: boolean,
        ) =>
          cards.write({
            threadId,
            runId: card.runId,
            key: ShownCards.shownKey("browser", card.url),
            name: card.name,
            target: { tool: "browser", url: card.url, ...(isInTab && { tabId }) },
          });
        if (before !== undefined && before.url !== url) {
          tabs.delete(tab);
          yield* write(before, false);
        }
        if (page === null || url === null || loadError !== undefined) return;
        const name = (title?.trim() || `${page.host}${page.pathname}`).slice(0, LONGEST_NAME);
        if (before?.runId === runId && before.url === url && before.name === name) return;
        const card = { runId, url, name };
        if (!(yield* write(card, true))) return;
        tabs.delete(tab);
        tabs.set(tab, card);
        const [oldest] = tabs.keys();
        if (tabs.size > KEPT_TABS && oldest !== undefined) tabs.delete(oldest);
      },
      // A page is open whether or not its card is.
      Effect.catchCause((cause) =>
        Effect.logWarning("the card of a bot's page could not be written", { cause }),
      ),
    ),
  });
});

export const layer = Layer.effect(PreviewCards, make);
