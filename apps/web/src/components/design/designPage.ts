import { designChildren, type DesignElements } from "@yunoo/client-runtime/state/design";
import { isEnvironmentAway } from "@yunoo/client-runtime/state/inbox";
import type { DesignTarget, EnvironmentId, ThreadId } from "@yunoo/contracts";
import { createContext, use, useState } from "react";

import { designEnvironment } from "~/state/design";
import { useServerConfigs } from "~/state/entities";
import { useEnvironment } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";

import { showDesignPage, useShownDesignPage } from "./designCameras";

/** Which page is shown, and how to show another one. */
export interface DesignPageChoice {
  /** It may be gone since: the first page is then shown. */
  readonly shownId: string | null;
  readonly show: (pageId: string) => void;
  /** The page the bot works on, while an empty one is shown: to `follow` once the hands are free. */
  readonly waitingId: string | null;
  readonly follow: () => void;
}

/** What the panel decided for the thread it is open in. */
export const DesignPageContext = createContext<DesignPageChoice | null>(null);

export function useDesignPage(fileKey: string): DesignPageChoice {
  const last = useShownDesignPage(fileKey);
  const opened = use(DesignPageContext);
  return (
    opened ?? {
      shownId: last,
      show: (pageId) => showDesignPage(fileKey, pageId),
      waitingId: null,
      follow: () => {},
    }
  );
}

/**
 * The page a thread opens its design on: the one a person chose in this thread, else the one its bot
 * worked on last, else the one the file was last open on. Once it is open, the bot takes nobody away
 * from a drawing: only an empty page gives way to the one it works on.
 */
export function useOpenedDesignPage({
  environmentId,
  target,
  threadId,
  threadStarted,
  fileKey,
  elements,
}: {
  readonly environmentId: EnvironmentId;
  readonly target: DesignTarget;
  readonly threadId: ThreadId;
  readonly threadStarted: boolean;
  readonly fileKey: string;
  readonly elements: DesignElements | null;
}): DesignPageChoice & {
  /** False until it is known: a page shown before would be replaced under the eyes. */
  readonly isKnown: boolean;
} {
  // The threads of a project share its file, and each has its own page of it.
  const choiceKey = target.type === "thread" ? fileKey : `${fileKey}:${threadId}`;
  const chosen = useShownDesignPage(choiceKey);
  const last = useShownDesignPage(fileKey);
  const isTold =
    useServerConfigs().get(environmentId)?.environment.capabilities.designWorkedPage === true;
  const query = useEnvironmentQuery(
    isTold && threadStarted
      ? designEnvironment.workedPage({ environmentId, input: { target, threadId } })
      : null,
  );
  // A design that is still here is shown without waiting for a server that does not answer.
  const phase = useEnvironment(environmentId)?.connection.phase;
  const isAway = phase !== undefined && isEnvironmentAway(phase);
  /** The bot's page that is shown, null for none, and in which thread it was opened. */
  const [opened, setOpened] = useState<{
    readonly threadId: ThreadId;
    readonly pageId: string | null;
  }>();
  // The panel stays when another thread of the same project is opened.
  const followed = opened?.threadId === threadId ? opened.pageId : undefined;

  const isAnswered =
    !isTold || !threadStarted || isAway || query.data !== null || query.error !== null;
  const has = (id: string | null | undefined): id is string =>
    id != null && elements?.get(id)?.type === "page";
  const shownId = [chosen, followed, last].find(has) ?? null;
  const worked = query.data?.pageId ?? null;
  const here = has(worked) ? worked : null;
  if (elements !== null && isAnswered && followed === undefined) {
    setOpened({ threadId, pageId: here });
  }
  const isEmpty = () => {
    if (elements === null) return false;
    const page = shownId ?? designChildren(elements, null)[0]?.id;
    return page === undefined || designChildren(elements, page).length === 0;
  };
  const isWaiting = followed !== undefined && here !== followed && !has(chosen) && isEmpty();

  return {
    shownId: shownId ?? chosen ?? last,
    show: (pageId) => {
      showDesignPage(choiceKey, pageId);
      if (choiceKey !== fileKey) showDesignPage(fileKey, pageId);
    },
    waitingId: isWaiting ? here : null,
    follow: () => setOpened({ threadId, pageId: here }),
    isKnown: followed !== undefined,
  };
}
