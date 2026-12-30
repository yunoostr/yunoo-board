import type { EnvironmentId } from "@yunoo/contracts";
import { create } from "zustand";

import type { AutomationShow } from "../../automations/automationsListed";

interface AutomationsView {
  readonly show: AutomationShow;
  /** Null while the search is closed. */
  readonly query: string | null;
  /** The machines to show; every one when there is none. */
  readonly machines: ReadonlyArray<EnvironmentId>;
  /** The last one opened, which the page opens on. */
  readonly last: { readonly environmentId: string; readonly automationId: string } | null;
  /** Deleted a moment ago: the list may still have it. */
  readonly deleted: ReadonlyArray<string>;
}

/** What the owner asked to see of the automations, kept while the app is open. */
export const useAutomationsView = create<AutomationsView>()(() => ({
  show: "all",
  query: null,
  machines: [],
  last: null,
  deleted: [],
}));

/** Never opens it again by itself. */
export const forgetAutomation = (id: string) =>
  useAutomationsView.setState(({ deleted, last }) => ({
    deleted: [...deleted, id],
    last: last?.automationId === id ? null : last,
  }));
