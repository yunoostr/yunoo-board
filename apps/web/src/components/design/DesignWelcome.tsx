import { scopedThreadKey } from "@yunoo/client-runtime/environment";
import type { DesignElement, EnvironmentId } from "@yunoo/contracts";
import { isSavedDesign } from "@yunoo/shared/designLibrary";
import { msg, T, useGT, useMessages } from "gt-react";
import {
  ImageUpIcon,
  type IconComponent,
  MonitorIcon,
  ScrollTextIcon,
  SmartphoneIcon,
  WorkflowIcon,
} from "~/icons";
import { type RefObject, use, useLayoutEffect, useRef, useState } from "react";

import { composerDraftHasUserContent, useComposerDraftStore } from "~/composerDraftStore";
import { cn } from "~/lib/utils";
import { useBotsOf } from "~/state/bots";
import { StillBotAvatar } from "../bots/BotAvatar";
import { type DesignConversation, DesignConversationContext } from "./designConversation";

/** A text being written on the canvas is no element yet, and has the canvas to itself. */
const HIDDEN_WHILE_WRITING = "[[data-design-panel]:has([role=application]_textarea)_&]:invisible";

/**
 * The fields a person types in. Menus, switches and file pickers keep their choice in an input too,
 * and that of a menu has no type: it is only hidden from everyone.
 */
const TYPED_FIELDS =
  "textarea, input:is(:not([type]), [type=text], [type=search], [type=email], [type=url], [type=tel], [type=password])";

/** What stands over the message, such as an answer to a bot that waits, keeps its text to itself. */
const hasWrittenField = (composer: HTMLElement) =>
  composer.querySelector("[data-answer-begun]") !== null ||
  [...composer.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(TYPED_FIELDS)].some(
    (field) =>
      field.ariaHidden !== "true" && !field.hasAttribute("readonly") && field.value.trim() !== "",
  );

interface DesignWelcomeProps {
  readonly environmentId: EnvironmentId;
  readonly elements: ReadonlyMap<string, DesignElement>;
  /** False until the file is there. */
  readonly isLoaded: boolean;
  readonly canEdit: boolean;
  readonly isPageEmpty: boolean;
  /** A tool that draws is chosen: the canvas is left free for it. */
  readonly isDrawing: boolean;
  readonly canvas: RefObject<HTMLDivElement | null>;
}

/** What an empty canvas shows: a way to ask for a drawing in an empty file, else a few words. */
export function DesignWelcome({
  environmentId,
  elements,
  isLoaded,
  canEdit,
  isPageEmpty,
  isDrawing,
  canvas,
}: DesignWelcomeProps) {
  const conversation = use(DesignConversationContext);
  const isEmpty = [...elements.values()].every(
    ({ type }) => type === "page" || isSavedDesign(type),
  );
  // Once something was drawn, taking it away again does not bring the question back.
  const [hasEnded, setHasEnded] = useState<boolean | null>(null);
  if (!isLoaded) return null;
  if (hasEnded === null) setHasEnded(!isEmpty);
  const hasQuestion =
    canEdit &&
    hasEnded === false &&
    conversation !== null &&
    (conversation.canAsk || conversation.composerSlot !== null);
  if (hasQuestion) {
    return (
      <DesignQuestion
        environmentId={environmentId}
        conversation={conversation}
        isEmpty={isEmpty}
        isDrawing={isDrawing}
        canvas={canvas}
        onEnd={() => setHasEnded(true)}
      />
    );
  }
  if (!isPageEmpty || isDrawing) return null;
  return (
    <p
      className={cn(
        "pointer-events-none absolute inset-x-6 top-1/2 text-center text-muted-foreground text-sm",
        HIDDEN_WHILE_WRITING,
      )}
    >
      {canEdit ? (
        <T>Nothing on this page yet. Draw a frame or pick a format.</T>
      ) : (
        <T>Nothing on this page yet.</T>
      )}
    </p>
  );
}

interface Starter {
  readonly icon: IconComponent;
  readonly label: string;
  readonly hint?: string;
  /** Names Design, or a bot that also writes code could build the thing instead of drawing it. */
  readonly request: string;
  readonly picksImage?: boolean;
}

const STARTERS: ReadonlyArray<Starter> = [
  {
    icon: SmartphoneIcon,
    label: msg("An app screen"),
    request: msg("In Design, draw an app screen:"),
  },
  {
    icon: MonitorIcon,
    label: msg("A website"),
    hint: msg("computer and phone"),
    request: msg("In Design, draw a website for computer and phone:"),
  },
  {
    icon: ScrollTextIcon,
    label: msg("A poster or a logo"),
    request: msg("In Design, draw a poster or a logo:"),
  },
  {
    icon: WorkflowIcon,
    label: msg("A diagram"),
    hint: msg("shapes and arrows"),
    request: msg("In Design, draw a diagram with shapes and arrows:"),
  },
  {
    icon: ImageUpIcon,
    label: msg("Start from an image"),
    request: msg("In Design, draw something based on this image:"),
    picksImage: true,
  },
];

function DesignQuestion({
  environmentId,
  conversation,
  isEmpty,
  isDrawing,
  canvas,
  onEnd,
}: Pick<DesignWelcomeProps, "environmentId" | "isDrawing" | "canvas"> & {
  readonly conversation: DesignConversation;
  readonly isEmpty: boolean;
  readonly onEnd: () => void;
}) {
  const { botId, composerSlot, draftTarget, isComposerInUse, isSending, work } = conversation;
  const place = useRef<HTMLDivElement>(null);
  // Read here too: a refused request is back in the draft one render before the composer says so.
  const hasDraft = useComposerDraftStore((store) =>
    composerDraftHasUserContent(store.getComposerDraft(draftTarget)),
  );
  const hasUnsent = conversation.hasUnsent || hasDraft;
  const { bots, loaded: areBotsLoaded } = useBotsOf(botId === null ? null : environmentId);
  const bot = bots.find(({ id }) => id === botId);
  // The thread a request was sent in, null for one that its first message is about to start.
  const thread = typeof draftTarget === "string" ? null : scopedThreadKey(draftTarget);
  const [asked, setAsked] = useState<{ readonly thread: string | null } | null>(null);
  if (asked === null) {
    if (work === "under-way") setAsked({ thread });
  } else if (asked.thread !== thread) {
    setAsked(asked.thread === null ? { thread } : null);
  }
  const isUnderWay =
    work === "under-way" || (work === "none" && asked !== null && asked.thread !== null);

  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- where the focus is decides when the question leaves, and only the page knows it
  useLayoutEffect(() => {
    if (isEmpty) return;
    const composer = place.current;
    const hasWords = () =>
      hasUnsent || isSending || (composer !== null && hasWrittenField(composer));
    const isInComposer = () => composer?.contains(document.activeElement) === true;
    const isInMenu = () => !isInComposer() && document.activeElement !== document.body;
    /** Ends the welcome unless the composer is held. */
    const settle = () => {
      if (composerSlot !== null && isComposerInUse() && (hasWords() || isInMenu())) return true;
      if (isInComposer()) canvas.current?.focus({ preventScroll: true });
      onEnd();
      return false;
    };
    if (!settle() || composer === null) return;
    // Someone is in the middle of a sentence or in a menu: the composer alone stays, where it is,
    // until the sentence has gone or they go on to something else in Design. A refused one comes
    // back there, with the reason.
    const panel = canvas.current?.closest("[data-design-panel]");
    const onElsewhere = ({ target, type }: Event) => {
      if (!(target instanceof Node) || !panel?.contains(target)) return;
      if (composer?.contains(target) !== true) onEnd();
      // Back from a menu with nothing written: the canvas takes the focus, which ends it.
      else if (type === "focusin" && !hasWords()) {
        canvas.current?.focus({ preventScroll: true });
      }
    };
    document.addEventListener("pointerdown", onElsewhere, true);
    document.addEventListener("focusin", onElsewhere, true);
    // A field goes away once its text has gone, and nothing is rendered here for it.
    const fields = new MutationObserver(settle);
    fields.observe(composer, { childList: true, subtree: true });
    return () => {
      fields.disconnect();
      document.removeEventListener("pointerdown", onElsewhere, true);
      document.removeEventListener("focusin", onElsewhere, true);
    };
  });

  return (
    <div
      data-design-welcome
      className={cn(
        // Isolated, so the tools below stay over the composer.
        "pointer-events-none absolute inset-0 isolate flex flex-col overflow-y-auto scrollbar-gutter-both px-4 pb-20 before:shrink-0 before:basis-[max(1.5rem,calc(50%-12rem))] @min-[40rem]/design:px-8",
        HIDDEN_WHILE_WRITING,
        isDrawing && "invisible",
      )}
    >
      {composerSlot === null ? null : conversation.banners}
      <div
        className={cn(
          "mx-auto w-full shrink-0",
          composerSlot === null ? "max-w-xs" : "max-w-(--chat-content-max-width)",
        )}
      >
        <div className={cn("flex items-center gap-3 px-1 pb-5", !isEmpty && "invisible")}>
          {bot !== undefined ? (
            <StillBotAvatar environmentId={environmentId} bot={bot} size={40} />
          ) : botId !== null && !areBotsLoaded ? (
            <span className="size-10 shrink-0" />
          ) : null}
          <h2 className="text-balance font-semibold text-xl tracking-tight @min-[40rem]/design:text-2xl">
            <T>What shall we draw?</T>
          </h2>
        </div>
        {composerSlot === null ? null : (
          <div ref={place}>
            <div
              ref={composerSlot}
              className="pointer-events-auto [&_[data-slot=composer-context-strip]]:bg-transparent"
            />
          </div>
        )}
        {conversation.isKnown ? (
          <div className={cn("flex flex-col gap-1", !isEmpty && "invisible")}>
            {isUnderWay ? (
              <p className="px-1 text-muted-foreground text-sm">
                <T>Work is under way. What is drawn shows up here.</T>
              </p>
            ) : (
              <>
                {conversation.canAsk ? <Starters conversation={conversation} /> : null}
                {asked !== null && work === "ended" && !hasUnsent ? (
                  <p className="px-1 pt-2 text-muted-foreground text-sm">
                    <T>Nothing is drawn yet. The conversation says what happened.</T>
                  </p>
                ) : null}
              </>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function Starters({ conversation }: { readonly conversation: DesignConversation }) {
  const gt = useGT();
  const messages = useMessages();
  const input = useRef<HTMLInputElement>(null);
  const [filled, setFilled] = useState<string | null>(null);
  const start = ({ request }: Starter, files: ReadonlyArray<File> = []) => {
    const text = `${messages(request)} `;
    conversation.onStart(text, { replaces: filled, files });
    setFilled(text);
  };
  return (
    <ul aria-label={gt`Starting points`} className="flex flex-col">
      {STARTERS.map((starter) => {
        const { icon: Icon, label, hint, picksImage } = starter;
        return (
          <li key={label}>
            <button
              type="button"
              className="pointer-events-auto flex min-h-9 w-full cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 text-start text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset pointer-coarse:min-h-11"
              onClick={() => (picksImage ? input.current?.click() : start(starter))}
            >
              <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              <span className="font-medium">{messages(label)}</span>
              {hint === undefined ? null : (
                <span className="min-w-0 truncate text-muted-foreground">{messages(hint)}</span>
              )}
            </button>
            {picksImage ? (
              <input
                ref={input}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(event) => {
                  const files = [...(event.currentTarget.files ?? [])];
                  event.currentTarget.value = "";
                  if (files.length > 0) start(starter, files);
                }}
              />
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
