import { useMatches, useRouter } from "@tanstack/react-router";
import {
  type SpaceRef,
  type SpaceView,
  botListsOfSpaces,
  isInOpenSpace,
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
  useAutomationSpaces,
  useInboxSpaces,
  useSpaceView,
  useWaitingEntries,
  startSpaceRepairs,
} from "~/state/spaces";
import { resolveThreadRouteTarget } from "~/threadRoutes";
import { isPageEntry } from "../../inbox/inbox.logic";
import {
  getMainAppThreadTarget,
  isAppModalPage,
  useNavigateToMainApp,
} from "../../sidebar/mainAppLocation";
import { type RailPage, railPageOf } from "../railPage";

/** Pages that show the conversations, or that open over them: a space chosen there shows its own. */
const OVER_THREADS: ReadonlySet<RailPage> = new Set(["threads", "usage", "settings"]);

/** An automation's page, or the request the inbox shows: they can be in several spaces. */
type ItemPlace =
  | {
      readonly kind: "automation";
      readonly environmentId: EnvironmentId;
      readonly automationId: string;
    }
  | { readonly kind: "inbox"; readonly environmentId: EnvironmentId; readonly id: string };

/** What the open page belongs to: a thread, a draft's bot, or a bot's own page. */
type RoutePlace =
  | { readonly kind: "thread"; readonly threadRef: ScopedThreadRef }
  | { readonly kind: "bot"; readonly environmentId: EnvironmentId; readonly botId: BotId };

function placeOfParams(params: Readonly<Partial<Record<string, string>>>): RoutePlace | null {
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
 * Goes where the open page is: a link, a notification or a search can lead to another space. A page
 * that belongs to none, such as the list of issues, leaves the space as it is.
 */
export function useFollowOpenedSpace() {
  const view = useSpaceView();
  const key = useMatches({
    select: (matches) => {
      const match = matches.at(-1);
      if (match === undefined || isAppModalPage(match.pathname)) return null;
      const params: Readonly<Partial<Record<string, string>>> = match.params;
      const itemPlace = (): ItemPlace | null => {
        if (params.environmentId !== undefined && params.automationId !== undefined) {
          return {
            kind: "automation",
            environmentId: params.environmentId as EnvironmentId,
            automationId: params.automationId,
          };
        }
        if (match.routeId !== "/_chat/inbox") return null;
        const { env, item } = match.search;
        return env === undefined || item === undefined
          ? null
          : { kind: "inbox", environmentId: env as EnvironmentId, id: item };
      };
      const place = itemPlace() ?? placeOfParams(params);
      return place === null ? null : JSON.stringify(place);
    },
  });
  const place = key === null ? null : (JSON.parse(key) as RoutePlace | ItemPlace);
  // Drawn again when the thread arrives: a link can open before its server answers.
  const shell = useQuietThreadShell(place?.kind === "thread" ? place.threadRef : null);
  const waiting = useWaitingEntries();
  const spacesOfItem = useInboxSpaces(view);
  const spacesOfAutomation = useAutomationSpaces(view);
  const spacesOf = (): ReadonlyArray<SpaceRef> => {
    if (place === null) return [];
    if (place.kind === "automation") {
      return spacesOfAutomation(place.environmentId, place.automationId);
    }
    if (place.kind === "inbox") {
      const entry = waiting.find((candidate) => isPageEntry(candidate, place));
      return entry === undefined ? [] : spacesOfItem(entry);
    }
    const space = place.kind === "thread" && shell === null ? null : spaceOfPlace(view, place);
    return space === null ? [] : [space];
  };
  const spaces = spacesOf();
  const spaceIds = spaces.map(spaceKey).join("\n");
  const followed = useRef<string | null>(null);
  const follow = useStableCallback((key: string | null, spaceIds: string) => {
    if (key === null) {
      followed.current = null;
      return;
    }
    const [space] = spaces;
    if (spaceIds === "" || space === undefined || place === null) return;
    if (place.kind === "thread") useSpaceStore.getState().readThread(space, place.threadRef);
    // Once per page: a bot moved while its thread is open does not take the person with it.
    if (followed.current === key) return;
    followed.current = key;
    if (!isInOpenSpace(view, spaces)) useSpaceStore.getState().setOpen(space);
  });
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- opens the space of the page that history, a link or a notification led to
  useEffect(() => follow(key, spaceIds), [follow, key, spaceIds]);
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
    if (space === null) return;
    const page = railPageOf(location.pathname);
    // The automation that is open can be of the space left: its page shows the list of this one.
    if (page === "automations" && location.pathname !== "/automations") {
      void router.navigate({ to: "/automations" });
    }
    if (!OVER_THREADS.has(page)) return;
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
