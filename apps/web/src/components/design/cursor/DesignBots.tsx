import type { DesignElements } from "@yunoo/client-runtime/state/design";
import { designChildren } from "@yunoo/client-runtime/state/design";
import { type Bot, BOT_COLORS, type EnvironmentId } from "@yunoo/contracts";
import { botLookOf } from "@yunoo/shared/botLook";
import { useGT } from "gt-react";
import { createContext, type ReactNode, use, useState } from "react";

import { useBotsOf } from "~/state/bots";
import { designEnvironment } from "~/state/design";
import { useEnvironment } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";

import { type DesignCameraStore, designCamera } from "../designCameras";
import { useDesignPage } from "../designPage";
import { handOf, pageOf } from "./cursorSpots";
import { HandDrawing } from "./HandDrawing";
import { HAND_SIZE, type Hand, HANDS } from "./hands";

export interface DesignBot {
  /** One hand for each thread it works in. */
  readonly threadId: string;
  readonly name: string;
  readonly color: string;
  readonly hand: Hand;
  /** Another number is another gesture. */
  readonly count: number;
  readonly elementId: string;
  readonly pageId: string;
}

interface DesignBotsAtWork {
  readonly bots: ReadonlyArray<DesignBot>;
  readonly elements: DesignElements;
  /** The file before the last deletion: a hand stays where the element was. */
  readonly removed: DesignElements;
  readonly shownPageId: string | null;
  readonly camera: DesignCameraStore | null;
}

const NO_ELEMENTS: DesignElements = new Map();
export const DesignBotsContext = createContext<DesignBotsAtWork>({
  bots: [],
  elements: NO_ELEMENTS,
  removed: NO_ELEMENTS,
  shownPageId: null,
  camera: null,
});
export const useDesignBots = () => use(DesignBotsContext);

/** A bot with a picture has no color of its own: it keeps the one its id gives. */
export const colorOf = ({ id, picture }: Bot): string => {
  if (picture.kind === "yunoo") return botLookOf(picture).color;
  const sum = [...id].reduce((total, letter) => total + letter.charCodeAt(0), 0);
  return BOT_COLORS[sum % BOT_COLORS.length]!;
};

const hasLost = (before: DesignElements, after: DesignElements) => {
  for (const id of before.keys()) if (!after.has(id)) return true;
  return false;
};

/** Tells the canvas and the lists around it which bots are at work in this file, and where. */
export function DesignBotsProvider({
  environmentId,
  fileKey,
  elements: loaded,
  children,
}: {
  readonly environmentId: EnvironmentId;
  readonly fileKey: string;
  readonly elements: DesignElements | null;
  readonly children: ReactNode;
}) {
  const elements = loaded ?? NO_ELEMENTS;
  const isTold =
    useEnvironment(environmentId)?.serverConfig?.environment.capabilities.designBots === true;
  const atWork = useEnvironmentQuery(
    isTold ? designEnvironment.bots({ environmentId, input: {} }) : null,
  );
  const known = useBotsOf(environmentId).bots;
  const { shownId } = useDesignPage(fileKey);
  const [seen, setSeen] = useState({ elements, removed: NO_ELEMENTS });
  if (seen.elements !== elements) {
    setSeen({
      elements,
      removed: hasLost(seen.elements, elements) ? seen.elements : seen.removed,
    });
  }

  // As the editor chooses it.
  const shownPageId = elements.has(shownId ?? "")
    ? shownId
    : (designChildren(elements, null)[0]?.id ?? null);
  // A list that stopped coming in says nothing of who is still at work.
  const bots = (atWork.isSuccess ? (atWork.data ?? []) : []).flatMap(
    ({ botId, threadId, elementId, gesture, count }): ReadonlyArray<DesignBot> => {
      const bot = known.find(({ id }) => id === botId);
      const pageId = pageOf(elements, elementId) ?? pageOf(seen.removed, elementId);
      if (bot === undefined || pageId === null) return [];
      const hand = handOf(gesture);
      return [{ threadId, name: bot.name, color: colorOf(bot), hand, count, elementId, pageId }];
    },
  );
  return (
    <DesignBotsContext
      value={{
        bots,
        elements,
        removed: seen.removed,
        shownPageId,
        camera: shownPageId === null ? null : designCamera(`${environmentId}:${shownPageId}`),
      }}
    >
      {children}
    </DesignBotsContext>
  );
}

const MARK_SCALE = 18 / HAND_SIZE;
/** What a hand holds could not be read this small. */
const markHand = (hand: Hand): Hand => (hand === "grab" || hand === "move" ? hand : "point");

/**
 * The small hands of the bots at work in an element, for its row in a list. Those in what it holds
 * are there too, unless `isOpen`: what it holds then has rows of its own.
 */
export function DesignBotMarks({
  elementId,
  isOpen = false,
}: {
  readonly elementId: string;
  readonly isOpen?: boolean;
}) {
  const gt = useGT();
  const { bots, elements, removed } = useDesignBots();
  const isInside = (id: string): boolean => {
    if (id === elementId) return true;
    // What was just deleted has no row any more.
    if (isOpen && elements.has(id)) return false;
    const parentId = (elements.get(id) ?? removed.get(id))?.parentId ?? null;
    return parentId !== null && isInside(parentId);
  };
  const here = bots.filter((bot) => isInside(bot.elementId));
  if (here.length === 0) return null;
  return (
    <span className="ms-auto flex shrink-0 ps-1">
      {here.map(({ threadId, name, color, hand }) => {
        const [x, y] = HANDS[markHand(hand)].tip;
        const scale = MARK_SCALE * (HAND_SIZE / 124);
        return (
          <span
            key={threadId}
            role="img"
            aria-label={gt`${{ name }} is at work here`}
            className="relative size-4.5"
          >
            <span
              className="absolute"
              // The drawing starts at the hand's tip.
              style={{ left: (x + 12) * scale, top: (y + 12) * scale, scale: MARK_SCALE }}
            >
              <HandDrawing key={markHand(hand)} hand={markHand(hand)} color={color} />
            </span>
          </span>
        );
      })}
    </span>
  );
}
