import type { PullRequestDetail } from "@yunoo/contracts";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import type { PullRequestStackState } from "../../features/pull-requests/usePullRequestStack";
import { PullRequestFoot } from "./PullRequestFoot";
import { useSheets, type PullRequestSheetName } from "./useSheets";

const perform = vi.hoisted(() => vi.fn());
const Box = vi.hoisted(() => (props: { readonly children?: ReactNode }) => (
  <div>{props.children}</div>
));

vi.mock("react-native", () => ({ View: Box }));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({ navigate: vi.fn() }) }));
vi.mock("../../features/pull-requests/usePullRequestReviewDraft", () => ({
  usePullRequestReviewDraft: () => ({ draft: { comments: [] } }),
}));
vi.mock("../../features/pull-requests/usePullRequestMerge", () => ({
  usePullRequestMerge: ({ pr }: { readonly pr: PullRequestDetail }) => ({
    status: pr.state === "open" ? null : { label: "Merged", final: true },
    stateAction: { busy: false },
    canMerge: pr.state === "open",
    canAutoMerge: false,
    autoAction: "enable-auto-merge",
    reason: null,
    scope: null,
    methods: ["squash"],
    method: "squash",
    busy: false,
    confirmation: () => ({
      title: "Merge?",
      message: "Merge #7 into main.",
      confirmLabel: "Merge",
    }),
    perform,
  }),
}));
vi.mock("../NdIcon", () => ({ NdIcon: () => null }));
vi.mock("../NdRow", () => ({ NdRow: () => null }));
vi.mock("../NdText", () => ({ NdText: Box }));
vi.mock("../NdPill", () => ({
  NdPageActions: (props: { readonly children?: ReactNode }) => <footer>{props.children}</footer>,
  NdPill: (props: {
    readonly label: string;
    readonly disabled?: boolean;
    readonly onPress: () => void;
  }) => (
    <button type="button" disabled={props.disabled} onClick={props.onPress}>
      {props.label}
    </button>
  ),
}));
vi.mock("../NdSheet", () => ({
  NdSheet: (props: { readonly open: boolean; readonly children?: ReactNode }) =>
    props.open ? <section>{props.children}</section> : null,
}));

const params = { environmentId: "env", projectId: "shop", repository: "pots/shop", number: 7 };
const pullRequest = (state: PullRequestDetail["state"]) =>
  ({
    number: 7,
    state,
    baseBranch: "main",
    headSha: "a1",
    checks: [],
    reviewers: [],
  }) as Partial<PullRequestDetail> as PullRequestDetail;

it("says in the open sheet that the pull request was merged elsewhere", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  function Page(props: { readonly pr: PullRequestDetail }) {
    const sheets = useSheets<PullRequestSheetName>();
    return (
      <PullRequestFoot
        params={params}
        pr={props.pr}
        stack={{ stack: null } as Partial<PullRequestStackState> as PullRequestStackState}
        sheets={sheets}
        canReview={false}
        activity={null}
        activityError={null}
      />
    );
  }
  const page = document.createElement("div");
  const root = createRoot(page);
  act(() => root.render(<Page pr={pullRequest("open")} />));
  act(() => page.querySelector<HTMLButtonElement>("footer button")!.click());
  const button = () => page.querySelector<HTMLButtonElement>("section button")!;
  expect(button().disabled).toBe(false);

  act(() => root.render(<Page pr={pullRequest("merged")} />));
  expect(page.querySelector("footer")).toBeNull();
  expect(page.querySelector("section")?.textContent).toContain("It has already been merged.");
  expect(button().disabled).toBe(true);
  act(() => button().click());
  expect(perform).not.toHaveBeenCalled();
  act(() => root.unmount());
});
