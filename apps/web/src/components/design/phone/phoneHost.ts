/**
 * What the phone's app told the drawing, and what the drawing tells it. The page has no network: the
 * elements and the files are all handed over here, and nothing else is taken.
 */
import type { DesignElement } from "@yunoo/contracts";
import {
  decodeDesignPhoneCommand,
  type DesignPhoneCommand,
  type DesignPhoneNews,
} from "@yunoo/shared/designPhone";
import * as Base64 from "effect/encoding/Base64";
import * as Option from "effect/Option";
import * as Result from "effect/Result";

type Elements = ReadonlyMap<string, DesignElement>;

export interface PhoneState {
  /** Null until the app has handed over a drawing. */
  readonly elements: Elements | null;
  /** Where the app asked to go last. Another object each time, to go there again. */
  readonly place: { readonly pageId: string | null; readonly screenId: string | null };
  readonly isTrying: boolean;
  readonly marks: PhoneMarks;
}
export type PhoneMarks = Omit<Extract<DesignPhoneCommand, { type: "marks" }>, "type">;

export interface PhoneHost {
  readonly receive: (message: string) => void;
  readonly tell: (news: DesignPhoneNews) => void;
  readonly state: () => PhoneState;
  readonly subscribe: (listener: () => void) => () => void;
}

export function phoneHost(
  post: (message: string) => void,
  /** A file that came in whole. */
  onFile: (asset: string, bytes: Uint8Array<ArrayBuffer>) => void,
): PhoneHost {
  let state: PhoneState = {
    elements: null,
    place: { pageId: null, screenId: null },
    isTrying: false,
    marks: { selectedId: null, isWriting: false, pins: [] },
  };
  /** The parts of a change that is still coming in. */
  let arriving: Map<string, DesignElement> | null = null;
  const files = new Map<string, Array<string>>();
  const listeners = new Set<() => void>();
  const set = (next: Partial<PhoneState>) => {
    state = { ...state, ...next };
    for (const listener of listeners) listener();
  };

  const draw = (part: Extract<DesignPhoneCommand, { type: "drawing" }>) => {
    if (part.isWhole) arriving = new Map();
    arriving ??= new Map(state.elements);
    for (const id of part.deleted) arriving.delete(id);
    for (const element of part.elements) {
      // The same object until it changes, so only what did is drawn again.
      const known = state.elements?.get(element.id);
      arriving.set(element.id, known?.version === element.version ? known : element);
    }
    if (!part.isLast) return;
    set({ elements: arriving });
    arriving = null;
  };

  const take = ({ asset, part, parts, data }: Extract<DesignPhoneCommand, { type: "file" }>) => {
    const known = part === 0 ? [] : files.get(asset);
    // One that does not follow is of a file that was begun again.
    if (known === undefined || known.length !== part) return;
    files.set(asset, [...known, data]);
    if (part + 1 < parts) return;
    const bytes = (files.get(asset) ?? []).map((each) => Base64.decode(each));
    files.delete(asset);
    if (bytes.some(Result.isFailure)) return;
    const whole = bytes.map((each) => Result.getOrThrow(each));
    const all = new Uint8Array(whole.reduce((sum, { length }) => sum + length, 0));
    let at = 0;
    for (const each of whole) {
      all.set(each, at);
      at += each.length;
    }
    onFile(asset, all);
  };

  return {
    receive: (message) => {
      const command = Option.getOrNull(decodeDesignPhoneCommand(message));
      if (command === null) {
        return post(
          JSON.stringify({
            type: "failed",
            isOver: state.elements === null,
            reason: "A message could not be read.",
          } satisfies DesignPhoneNews),
        );
      }
      if (command.type === "drawing") draw(command);
      else if (command.type === "file") take(command);
      else if (command.type === "try") set({ isTrying: command.isTrying });
      else if (command.type === "marks") {
        const { selectedId, isWriting, pins } = command;
        set({ marks: { selectedId, isWriting, pins } });
      } else set({ place: { pageId: command.pageId, screenId: command.screenId } });
    },
    tell: (news) => post(JSON.stringify(news)),
    state: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
