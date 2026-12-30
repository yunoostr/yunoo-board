import { RegistryContext } from "@effect/atom-react";
import { AtomRegistry } from "effect/reactivity";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import { usePullRequestSending } from "./usePullRequestSending";

vi.mock("./usePullRequestDiff", () => ({
  pullRequestTarget: ({ environmentId, projectId, repository, number }: typeof params) => ({
    environmentId,
    input: { projectId, repository, number },
  }),
}));

const params = { environmentId: "env", projectId: "shop", repository: "pots/shop", number: 7 };

function open(registry: AtomRegistry.AtomRegistry, number = params.number) {
  let sending: ReturnType<typeof usePullRequestSending> | null = null;
  function Sheet() {
    sending = usePullRequestSending({ ...params, number }, "review");
    return null;
  }
  const root = createRoot(document.createElement("div"));
  act(() =>
    root.render(
      <RegistryContext value={registry}>
        <Sheet />
      </RegistryContext>,
    ),
  );
  return { sheet: () => sending!, close: () => act(() => root.unmount()) };
}

it("sends a review once, even from a sheet closed and opened again", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const registry = AtomRegistry.make();
  const first = open(registry);
  const { begin, end } = first.sheet();
  act(() => expect(begin()).toBe(true));
  first.close();

  const second = open(registry);
  expect(second.sheet().busy).toBe(true);
  expect(second.sheet().begin()).toBe(false);
  // Another pull request is not held back by this one.
  expect(open(registry, 8).sheet().busy).toBe(false);

  act(() => end("Offline"));
  expect(second.sheet()).toMatchObject({ busy: false, error: "Offline" });
  act(() => expect(second.sheet().begin()).toBe(true));
  expect(second.sheet().error).toBeNull();
});
