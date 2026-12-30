/** Every short series of gestures, against three rules. */
import {
  type DesignElement,
  DesignElementId,
  EnvironmentId,
  ProjectId,
  ThreadId,
} from "@yunoo/contracts";
import { flushSync } from "react-dom";
import { expect, it } from "vite-plus/test";
import { create } from "zustand";

import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { render } from "../../../../test/render";
import { wordsWithoutElements } from "./designSelection";
import { useDesignInMessages } from "./useDesignInMessages";

const environmentId = EnvironmentId.make("here");
const threadId = ThreadId.make("thread");
const design = { type: "project", projectId: ProjectId.make("shop") } as const;
const element = (name: string): DesignElement => ({
  id: DesignElementId.make(name),
  parentId: null,
  order: "a0",
  type: "frame",
  version: 1,
  props: { name },
});
const both = new Map(["a", "b"].map((name) => [name, element(name)]));
const withoutA = new Map([["b", element("b")]]);

interface Screen {
  readonly draft: DraftId;
  readonly selection: ReadonlyArray<string>;
  readonly isLooking: boolean;
  readonly hasBot: boolean;
  readonly hasA: boolean;
}
const start = { selection: [], isLooking: false, hasBot: false, hasA: true };
const useScreen = create<Screen>(() => ({ ...start, draft: DraftId.make("start") }));
const set = (change: Partial<Screen>) => flushSync(() => useScreen.setState(change));
function Design({ draft }: { readonly draft: DraftId }) {
  const screen = useScreen();
  const elements = screen.hasA || screen.isLooking ? both : withoutA;
  useDesignInMessages({
    environmentId,
    fileKey: "here:shop",
    messages: { design, threadId, draftTarget: draft, canPointAt: screen.hasBot },
    file: { format: 1, revision: 1, elements, batches: [] },
    elements,
    fonts: 0,
    size: null,
    selection: screen.selection,
    chosenIds: screen.selection.filter((id) => elements.has(id)),
    isLooking: screen.isLooking,
    onLeaveVersion: undefined,
    onSelect: () => {},
  });
  return null;
}

const picks = { a: ["a"], b: ["b"], none: [], several: ["a", "b"] } as const;
const GESTURES = ["a", "b", "none", "several", "look", "back", "send", "remove", "gone", "bot"];
const isPick = (gesture: string): gesture is keyof typeof picks => gesture in picks;

function broken(gestures: ReadonlyArray<string>, draft: DraftId, startsWithBot: boolean) {
  const store = useComposerDraftStore.getState();
  const read = () => useComposerDraftStore.getState().getComposerDraft(draft);
  const label = () => read()?.designElements[0]?.elementId ?? null;
  let words = "first";
  store.setPrompt(draft, words);
  const screen = { isLooking: false, hasBot: startsWithBot, hasA: true };
  if (startsWithBot) set({ hasBot: true });
  /** The last selection made by hand, when it was in the present and for the message in hand. */
  let pick: string | null = null;
  /** The selected element whose label was taken away by hand. */
  let removed: string | null = null;
  for (const gesture of gestures) {
    const before = { label: label(), prompt: read()?.prompt };
    const known = pick;
    if (isPick(gesture)) {
      if (!screen.hasA && !screen.isLooking && gesture !== "b" && gesture !== "none") continue;
      pick = screen.isLooking ? null : gesture;
      set({ selection: [...picks[gesture]] });
    } else if (gesture === "send") {
      store.clearComposerContent(draft);
      words += " next";
      store.setPrompt(draft, words);
      pick = null;
      removed = null;
      if (label() !== null) return `${gesture}: a new message starts with a label`;
      continue;
    } else if (gesture === "remove") {
      store.setDesignElements(draft, [], words);
      if (before.label !== null && before.label === pick) removed = pick;
      continue;
    } else {
      if (gesture === "gone") screen.hasA = !screen.hasA;
      else if (gesture === "bot") screen.hasBot = true;
      else screen.isLooking = gesture === "look";
      set(screen);
    }
    const after = { label: label(), prompt: read()?.prompt ?? "" };
    if (wordsWithoutElements(after.prompt) !== words) return `${gesture}: the words changed`;
    if (after.label !== null && after.label !== before.label && after.label !== pick)
      return `${gesture}: ${after.label} was not selected by hand for this message`;
    const isHeard = isPick(gesture) && !screen.isLooking && screen.hasBot;
    if (isHeard && (gesture === "a" || gesture === "b")) {
      if (known !== gesture && after.label !== gesture) return `${gesture}: no label`;
      if (removed === gesture && known === gesture && after.label !== null)
        return `${gesture}: selected again, its label came back`;
    }
    if (isPick(gesture) && gesture !== known) removed = null;
    if (isHeard && gesture === "several" && after.label !== null) return "several: a label";
    if ((gesture === "gone" || gesture === "look") && after.prompt !== before.prompt)
      return `${gesture}: not a selection, and it changed the message`;
  }
  return null;
}

it.each([
  ["a bot", true],
  ["no bot yet", false],
])("keeps the rules in every series of four gestures, with %s", async (_, startsWithBot) => {
  function Each() {
    const draft = useScreen((screen) => screen.draft);
    return <Design key={draft} draft={draft} />;
  }
  await using _screen = await render(<Each />);
  const failures: Array<string> = [];
  const gestures = GESTURES.filter((gesture) => gesture !== "bot" || !startsWithBot);
  const all = [1, 2, 3, 4].reduce<ReadonlyArray<ReadonlyArray<string>>>(
    (series) => series.flatMap((each) => gestures.map((gesture) => [...each, gesture])),
    [[]],
  );
  for (const [index, series] of all.entries()) {
    const draft = DraftId.make(`${startsWithBot}-${index}`);
    set({ ...start, draft });
    const failure = broken(series, draft, startsWithBot);
    if (failure !== null) failures.push(`${series.join(", ")} → ${failure}`);
    useComposerDraftStore.getState().clearComposerContent(draft);
  }
  expect(failures.slice(0, 20)).toEqual([]);
  expect(failures).toHaveLength(0);
});
