import { EnvironmentId, ProjectId } from "@yunoo/contracts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const native = vi.hoisted(() => ({ context: vi.fn(), open: vi.fn() }));
vi.mock("../../features/pull-requests/pullRequestGlyphs", () => ({ PullRequestGlyph: {} }));
vi.mock("../../native/useOpenPullRequest", () => ({
  useOpenPullRequest: (options: object) => {
    native.context(options);
    return native.open;
  },
}));
vi.mock("../NdRow", () => ({
  NdRow: (props: {
    readonly title: string;
    readonly trailing: string;
    readonly onPress: () => void;
  }) => <button onClick={props.onPress}>{`${props.title} ${props.trailing}`}</button>,
}));

import { IssuePullRequestRow } from "./IssuePullRequestRow";

it("opens the pull request of an issue in the app, from the issue's project", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const url = "https://github.com/pots/shop/pull/12";
  const page = document.createElement("div");
  const root = createRoot(page);
  act(() =>
    root.render(
      <IssuePullRequestRow
        environmentId={EnvironmentId.make("studio")}
        projectId={ProjectId.make("shop")}
        url={url}
      />,
    ),
  );
  const row = page.querySelector("button")!;
  expect(row.textContent).toBe("Pull request 12");
  act(() => row.click());
  expect(native.context).toHaveBeenLastCalledWith({
    context: { environmentId: "studio", projectId: "shop" },
  });
  expect(native.open).toHaveBeenCalledWith(url);
  act(() => root.unmount());
});
