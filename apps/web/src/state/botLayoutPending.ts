import { completeBotLayout } from "@yunoo/client-runtime/state/bots";
import type { BotId, BotLayout, EnvironmentId } from "@yunoo/contracts";
import { create } from "zustand";

interface PendingLayout {
  /** What the owner last dropped, shown in place of the server's layout. */
  readonly layout: BotLayout;
  /** The server's layout when the first drop was made: once it differs, the server has answered. */
  readonly base: BotLayout;
  /** Drops sent and not answered yet. */
  readonly inFlight: number;
}

/**
 * The layouts the owner just saved and the server has not sent back yet, by environment. They show
 * at once and the next gesture starts from them, so a second drop never undoes the first.
 */
export const useBotLayoutPendingStore = create<{
  readonly pending: Readonly<Partial<Record<EnvironmentId, PendingLayout>>>;
  readonly begin: (environmentId: EnvironmentId, layout: BotLayout, base: BotLayout) => void;
  /** `stored` is what the server kept; null when it refused the drop. */
  readonly settle: (
    environmentId: EnvironmentId,
    sent: BotLayout,
    stored: BotLayout | null,
  ) => void;
}>((set) => ({
  pending: {},
  begin: (environmentId, layout, base) =>
    set(({ pending }) => {
      const current = pending[environmentId];
      const open = current !== undefined && current.inFlight > 0;
      return {
        pending: {
          ...pending,
          [environmentId]: {
            layout,
            base: open ? current.base : base,
            inFlight: open ? current.inFlight + 1 : 1,
          },
        },
      };
    }),
  settle: (environmentId, sent, stored) =>
    set(({ pending }) => {
      const current = pending[environmentId];
      if (current === undefined) return { pending };
      // Nothing was dropped since: a refusal puts the server's layout back, and the layout the
      // server stored replaces the one sent, which it may have tidied.
      const latest = current.layout === sent;
      return {
        pending: {
          ...pending,
          [environmentId]:
            latest && stored === null
              ? undefined
              : {
                  ...current,
                  layout: latest && stored !== null ? stored : current.layout,
                  inFlight: current.inFlight - 1,
                },
        },
      };
    }),
}));

const sameLayout = (a: BotLayout, b: BotLayout) => JSON.stringify(a) === JSON.stringify(b);

/**
 * What the owner sees: the layout just dropped, until the server has answered and sent its own;
 * kept to the bots the server layout names.
 */
export function shownBotLayout(server: BotLayout, pending: PendingLayout | undefined): BotLayout {
  if (pending === undefined || (pending.inFlight === 0 && !sameLayout(server, pending.base))) {
    return server;
  }
  const ids: ReadonlyArray<BotId> = [
    ...server.ungrouped,
    ...server.groups.flatMap((group) => group.botIds),
  ];
  return completeBotLayout(
    ids.map((id) => ({ id })),
    pending.layout,
  );
}

/**
 * Shows `layout` now and sends it. A refusal puts the server's layout back; a success keeps the
 * layout shown until the server sends its own.
 */
export async function saveBotLayout(
  send: (layout: BotLayout) => Promise<{ readonly stored: BotLayout } | null>,
  environmentId: EnvironmentId,
  server: BotLayout,
  layout: BotLayout,
): Promise<void> {
  const { begin, settle } = useBotLayoutPendingStore.getState();
  begin(environmentId, layout, server);
  const sent = await send(layout);
  settle(environmentId, layout, sent === null ? null : sent.stored);
}
