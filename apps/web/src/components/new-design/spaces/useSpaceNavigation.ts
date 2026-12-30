import { useMatches, useRouter } from "@tanstack/react-router";
import {
  type SpaceRef,
  type SpaceView,
  botListsOfSpaces,
  sameSpace,
  spaceKey,
  spaceRefOf,
  spaceRefOfBot,
} from "@yunoo/client-runtime/state/open-space";
import type { BotId, EnvironmentId, ScopedThreadRef } from "@yunoo/contracts";
import { useEffect, useRef } from "react";

import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { useStableCallback } from "~/hooks/useStableCallback";
import { useSpaceStore } from "~/spaceStore";
import { readSidebarBots } from "~/state/bots";
import { readThreadShell, useQuietThreadShell } from "~/state/entities";
import {
  keepSpaceLists,
  readSpaceView,
  spaceRefOfShell,
  startSpaceRepairs,
  useSpaceView,
} from "~/state/spaces";
import { resolveThreadRouteTarget } from "~/threadRoutes";
import {
  getMainAppThreadTarget,
  isAppModalPage,
  useNavigateToMainApp,
} from "../../sidebar/mainAppLocation";
import { type RailPage, railPageOf } from "../railPage";

/** Pages that show the conversations, or that open over them: a space chosen there shows its own. */
const OVER_THREADS: ReadonlySet<RailPage> = new Set(["threads", "usage", "settings"]);

/** What the open page belongs to: a thread, a draft's bot, or a bot's own page. */
type RoutePlace =
  | { readonly kind: "thread"; readonly threadRef: ScopedThreadRef }
  | { readonly kind: "bot"; readonly environmentId: EnvironmentId; readonly botId: BotId };

function placeOfParams(params: {
  readonly environmentId?: string;
  readonly threadId?: string;
  readonly draftId?: string;
  readonly botId?: string;
}): RoutePlace | null {
  const target = resolveThreadRouteTarget(params);
  if (target?.kind === "server") return { kind: "thread", threadRef: target.threadRef };
  if (target?.kind === "draft") {
    const draft = useComposerDraftStore.getState().getDraftSession(DraftId.make(target.draftId));
    return draft?.botId === undefined
      ? null
      : { kind: "bot", environmentId: draft.environmentId, botId: draft.botId };
  }
  return params.environmentId === undefined || params.botId === undefined
    ? null
    : {
        kind: "bot",
        environmentId: params.environmentId as EnvironmentId,
        botId: params.botId as BotId,
      };
}

function spaceOfPlace(view: SpaceView, place: RoutePlace | null): SpaceRef | null {
  if (place === null) return null;
  if (place.kind === "bot") return spaceRefOfBot(view, place.environmentId, place.botId);
  const shell = readThreadShell(place.threadRef);
  return shell === null ? null : spaceRefOfShell(view, shell);
}

/**
 * Goes where an open thread or bot is: a link, a notification or a search can lead to another
 * space. A page that belongs to none, such as the inbox, leaves the space as it is.
 */
export function useFollowOpenedSpace() {
  const view = useSpaceView();
  const key = useMatches({
    select: (matches) => {
      const match = matches.at(-1);
      if (match === undefined || isAppModalPage(match.pathname)) return null;
      const place = placeOfParams(match.params);
      return place === null ? null : JSON.stringify(place);
    },
  });
  const place = key === null ? null : (JSON.parse(key) as RoutePlace);
  // Drawn again when the thread arrives: a link can open before its server answers.
  const shell = useQuietThreadShell(place?.kind === "thread" ? place.threadRef : null);
  const space = place?.kind === "thread" && shell === null ? null : spaceOfPlace(view, place);
  const spaceId = space === null ? null : spaceKey(space);
  const followed = useRef<string | null>(null);
  const follow = useStableCallback((key: string | null, spaceId: string | null) => {
    if (key === null) {
      followed.current = null;
      return;
    }
    if (spaceId === null || space === null || place === null) return;
    if (place.kind === "thread") useSpaceStore.getState().readThread(space, place.threadRef);
    // Once per page: a bot moved while its thread is open does not take the person with it.
    if (followed.current === key) return;
    followed.current = key;
    if (view.open !== null && !sameSpace(spaceRefOf(view.open), space)) {
      useSpaceStore.getState().setOpen(space);
    }
  });
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- opens the space of the thread that history, a link or a notification led to
  useEffect(() => follow(key, spaceId), [follow, key, spaceId]);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- keeps the servers' spaces on this device while the new design shows them
  useEffect(() => keepSpaceLists(), []);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- copies the latest version of a shared space to the servers that missed it
  useEffect(() => startSpaceRepairs(), []);
}

/** Moves between spaces, back to what was read there last. */
export function useSpaceNavigation() {
  const router = useRouter();
  const navigateToMainApp = useNavigateToMainApp();

  /** The last thread read in the space while it is still there, else its first bot, else home. */
  const goHome = (view: SpaceView, space: SpaceRef) => {
    const last = useSpaceStore.getState().lastThreads[spaceKey(space)];
    if (last !== undefined) {
      const there = spaceOfPlace(view, { kind: "thread", threadRef: last });
      if (there !== null && sameSpace(there, space)) {
        return router.navigate({ to: "/$environmentId/$threadId", params: last });
      }
    }
    const [first] = botListsOfSpaces(view, readSidebarBots().lists).flatMap(
      ({ away, environmentId, layout, space: of }) =>
        away || !sameSpace(spaceRefOf(of), space)
          ? []
          : [...layout.ungrouped, ...layout.groups.flatMap((group) => group.botIds)].map(
              (botId) => ({ environmentId, botId }),
            ),
    );
    return first === undefined
      ? router.navigate({ to: "/" })
      : router.navigate({ to: "/bots/$environmentId/$botId", params: first });
  };

  /**
   * Opens a space, or all of them for null. A conversation gives way to the space's own; any other
   * page stays and shows the space.
   */
  const enter = (space: SpaceRef | null) => {
    useSpaceStore.getState().setOpen(space);
    const { matches, location } = router.state;
    if (space === null || !OVER_THREADS.has(railPageOf(location.pathname))) return;
    const view = readSpaceView();
    const here = isAppModalPage(location.pathname)
      ? null
      : spaceOfPlace(view, placeOfParams(matches.at(-1)?.params ?? {}));
    if (here !== null && sameSpace(here, space)) return;
    void goHome(view, space);
  };

  /** Back to the conversation left for another page, unless the space was changed there. */
  const goToChats = () => {
    const view = readSpaceView();
    const target = getMainAppThreadTarget();
    const left =
      target === null
        ? null
        : spaceOfPlace(
            view,
            placeOfParams(
              target.kind === "server" ? { ...target.threadRef } : { draftId: target.draftId },
            ),
          );
    return view.open === null || (left !== null && sameSpace(left, spaceRefOf(view.open)))
      ? navigateToMainApp()
      : goHome(view, spaceRefOf(view.open));
  };

  return { enter, goToChats };
}
