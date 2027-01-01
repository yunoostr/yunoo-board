import { useRef, useState, type ReactNode } from "react";

import {
  dispatchCommandPalette,
  useCommandPaletteMount,
  useCommandPaletteStore,
} from "../commandPaletteStore";
import { ComposerHandleContext } from "../composerHandleContext";
import { resolveShortcutCommand } from "../keybindings";
import { defineChunk, useLoadedChunk } from "../lib/chunk";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { primaryServerKeybindingsAtom } from "../state/server";
import type { ChatComposerHandle } from "./chat/ChatComposer";
import { ThreadContextDragGhost } from "./chat/ThreadContextDragGhost";
import { overlayModeForCommand, type CommandPaletteReturnContext } from "./CommandPalette.logic";
import { PendingWindow } from "./PendingWindow";
import { CommandDialog } from "./ui/command";

const paletteChunk = defineChunk(() => import("./CommandPalette"));

/** What typing a key does to text at its end, for the keys that edit it. */
function typeKey(text: string, event: KeyboardEvent): string {
  if (event.key === "Backspace") return text.slice(0, -1);
  const shortcut =
    (event.ctrlKey || event.metaKey || event.altKey) && !event.getModifierState("AltGraph");
  return event.key.length === 1 && !shortcut ? text + event.key : text;
}

export function CommandPalette({ children }: { children: ReactNode }) {
  useCommandPaletteMount();
  const state = useCommandPaletteStore();
  const palette = useLoadedChunk(paletteChunk);
  const open = state.open && palette !== null;
  // Typed while the palette's code was on its way, for the session it was typed in.
  const [typed, setTyped] = useState({ session: state.session, text: "" });
  const typedText = typed.session === state.session ? typed.text : "";
  const setOpen = (next: boolean) => dispatchCommandPalette({ _tag: "SetOpen", open: next });
  // The typed text belongs to the search it was typed for, not to the next one of the session.
  const forgetTyped = () => setTyped({ session: state.session, text: "" });
  const openChildSearch = (mode: "files" | "content", context: CommandPaletteReturnContext) => {
    forgetTyped();
    dispatchCommandPalette({ _tag: "OpenChildSearch", mode, context });
  };
  const composerHandleRef = useRef<ChatComposerHandle | null>(null);

  const keyWhilePending = (event: KeyboardEvent) => {
    const command = resolveShortcutCommand(
      event,
      appAtomRegistry.get(primaryServerKeybindingsAtom),
      { matchCommand: (candidate) => overlayModeForCommand(candidate) !== null },
    );
    const mode = overlayModeForCommand(command);
    if (mode !== null) {
      event.preventDefault();
      if (!event.repeat) dispatchCommandPalette({ _tag: "ToggleMode", mode });
      return;
    }
    const { session } = state;
    setTyped((current) => ({
      session,
      text: typeKey(current.session === session ? current.text : "", event),
    }));
  };

  return (
    <ComposerHandleContext value={composerHandleRef}>
      <ThreadContextDragGhost />
      <CommandDialog
        open={open}
        onOpenChange={(next, eventDetails) => {
          // Held Escape emits repeat keydowns; only a fresh press should step back or close.
          if (!next && eventDetails.reason === "escape-key" && eventDetails.event.repeat) {
            eventDetails.cancel();
            return;
          }
          if (!next && eventDetails.reason === "escape-key" && state.mode !== "command") {
            eventDetails.cancel();
            forgetTyped();
            dispatchCommandPalette({ _tag: "BackToCommand" });
            return;
          }
          setOpen(next);
        }}
      >
        <div className="contents" inert={open}>
          {children}
        </div>
        {palette ? (
          <palette.CommandPaletteDialog
            mode={state.mode}
            session={state.session}
            openIntent={state.openIntent}
            typedText={typedText}
            setOpen={setOpen}
            openChildSearch={openChildSearch}
            initialContext={state.restoredSearch}
          />
        ) : state.open ? (
          <PendingWindow
            load={paletteChunk.load}
            onCancel={() => setOpen(false)}
            onKey={keyWhilePending}
          />
        ) : null}
      </CommandDialog>
    </ComposerHandleContext>
  );
}
