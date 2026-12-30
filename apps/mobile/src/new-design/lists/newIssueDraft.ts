import { Atom, type AtomRegistry } from "effect/reactivity";
import { useState } from "react";

interface NewIssueDraft {
  readonly title: string;
  readonly description: string;
  /** The place that was picked, by its key; empty until one is. */
  readonly destination: string;
  /** It is on its way. Kept here, not on the page: leaving the page does not stop it. */
  readonly posting: boolean;
  /** Why it could not be created, still there for who left the page meanwhile. */
  readonly error: string | null;
}

/** What was typed, kept until the issue is created: leaving the page by accident loses nothing. */
export const newIssueDraftAtom = Atom.make<NewIssueDraft>({
  title: "",
  description: "",
  destination: "",
  posting: false,
  error: null,
}).pipe(Atom.keepAlive, Atom.withLabel("mobile-new-issue-draft"));

/** Changes the draft, unless it is being sent: what is on screen is what leaves. */
export function editNewIssueDraft(
  registry: AtomRegistry.AtomRegistry,
  changes: Partial<Pick<NewIssueDraft, "title" | "description" | "destination">>,
) {
  const draft = registry.get(newIssueDraftAtom);
  if (!draft.posting) registry.set(newIssueDraftAtom, { ...draft, ...changes });
}

/** Marks the draft as being sent. Returns what leaves, or null when it already left. */
export function beginNewIssue(registry: AtomRegistry.AtomRegistry): NewIssueDraft | null {
  const draft = registry.get(newIssueDraftAtom);
  if (draft.posting || draft.title.trim() === "") return null;
  const pending = { ...draft, posting: true, error: null };
  registry.set(newIssueDraftAtom, pending);
  return pending;
}

/** Clears the text that was sent, and no other, or keeps it with the reason it was refused. */
export function finishNewIssue(
  registry: AtomRegistry.AtomRegistry,
  pending: NewIssueDraft,
  error: string | null,
) {
  if (registry.get(newIssueDraftAtom) !== pending) return;
  registry.set(newIssueDraftAtom, {
    ...pending,
    ...(error === null ? { title: "", description: "" } : {}),
    posting: false,
    error,
  });
}

/**
 * Where the issue goes: the place that was picked, else the first one there was to show. It never
 * moves on its own. When it can no longer be reached it stays, with `reachable` false.
 */
export function useNewIssuePlace<Place extends { readonly key: string }>(
  places: ReadonlyArray<Place>,
  picked: string,
): { readonly place: Place | undefined; readonly reachable: boolean } {
  const [shown, setShown] = useState<Place | undefined>(undefined);
  const key = picked || shown?.key;
  const found = key === undefined ? places[0] : places.find((place) => place.key === key);
  if (found && found.key !== shown?.key) setShown(found);
  return {
    place: found ?? (shown?.key === key ? shown : undefined),
    reachable: found !== undefined,
  };
}
