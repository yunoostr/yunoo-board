import { AtomRegistry } from "effect/reactivity";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import {
  beginNewIssue,
  editNewIssueDraft,
  finishNewIssue,
  newIssueDraftAtom,
  useNewIssuePlace,
} from "./newIssueDraft";

it("sends a draft once, even from a page opened again, and clears only what was sent", () => {
  const registry = AtomRegistry.make();
  editNewIssueDraft(registry, { title: "Opening hours", description: "Closed on Monday" });
  const first = beginNewIssue(registry);
  expect(first).toMatchObject({ title: "Opening hours", description: "Closed on Monday" });

  // The page was left and opened again while the first one is on its way.
  expect(beginNewIssue(registry)).toBeNull();
  editNewIssueDraft(registry, { title: "Another text" });
  expect(registry.get(newIssueDraftAtom).title).toBe("Opening hours");

  finishNewIssue(registry, first!, null);
  expect(registry.get(newIssueDraftAtom)).toMatchObject({ title: "", posting: false });
  editNewIssueDraft(registry, { title: "Another text" });
  finishNewIssue(registry, first!, null);
  expect(registry.get(newIssueDraftAtom).title).toBe("Another text");
});

it("keeps a refused draft with the reason", () => {
  const registry = AtomRegistry.make();
  editNewIssueDraft(registry, { title: "Opening hours" });
  finishNewIssue(registry, beginNewIssue(registry)!, "Offline");
  expect(registry.get(newIssueDraftAtom)).toMatchObject({
    title: "Opening hours",
    posting: false,
    error: "Offline",
  });
});

it("never moves an issue to another place on its own", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  let shown: ReturnType<typeof useNewIssuePlace> | null = null;
  function Page(props: { readonly places: ReadonlyArray<string>; readonly picked?: string }) {
    shown = useNewIssuePlace(
      props.places.map((key) => ({ key })),
      props.picked ?? "",
    );
    return null;
  }
  const root = createRoot(document.createElement("div"));
  const show = (places: ReadonlyArray<string>, picked?: string) =>
    act(async () => root.render(<Page places={places} {...(picked ? { picked } : {})} />));

  await show([]);
  expect(shown).toEqual({ place: undefined, reachable: false });
  await show(["shop"]);
  expect(shown).toEqual({ place: { key: "shop" }, reachable: true });
  // Another machine answers late, and is listed first.
  await show(["studio", "shop"]);
  expect(shown).toEqual({ place: { key: "shop" }, reachable: true });
  // The machine of the shop disconnects.
  await show(["studio"]);
  expect(shown).toEqual({ place: { key: "shop" }, reachable: false });
  await show(["studio"], "studio");
  expect(shown).toEqual({ place: { key: "studio" }, reachable: true });
  await act(async () => root.unmount());
});
