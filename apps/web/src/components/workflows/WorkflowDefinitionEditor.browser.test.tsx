import { EnvironmentId, type WorkflowDefinitionFiles } from "@yunoo/contracts";
import { Atom } from "effect/reactivity";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { render } from "../../../test/render";
import WorkflowDefinitionEditor from "./WorkflowDefinitionEditor";

const laptop = EnvironmentId.make("laptop");
const file = (name: string, workflows: ReadonlyArray<string>) => ({
  name,
  source: "// what it does\n",
  workflows,
  problems: [],
});
const state = vi.hoisted(() => ({
  files: [] as WorkflowDefinitionFiles["files"],
  asked: [] as Array<string>,
}));
const allowed = Atom.make(true);

vi.mock(import("../../confirmDialog"), async (original) => ({
  ...(await original()),
  requestConfirmDialog: (text: string) => {
    state.asked.push(text);
    return Promise.resolve(false);
  },
}));
vi.mock(import("../../state/server"), async (original) => {
  const actual = await original();
  const { saveWorkflowDefinition } = actual.serverEnvironment;
  return {
    ...actual,
    serverEnvironment: {
      ...actual.serverEnvironment,
      saveWorkflowDefinition: { ...saveWorkflowDefinition, permissionAtom: () => allowed },
    },
  };
});
vi.mock(import("../../state/query"), async (original) => ({
  ...(await original()),
  useEnvironmentQuery: (() => ({
    data: { directory: "/flows", single: false, revision: 1, problems: [], files: state.files },
    error: null,
    failure: null,
    isPending: false,
    refresh: vi.fn(),
  })) as never,
}));

function Editor(props: { readonly file: string; readonly isExisting: boolean }) {
  const [actions, setActions] = useState<HTMLElement | null>(null);
  return (
    <div className="flex h-96 flex-col">
      <div ref={setActions} />
      <WorkflowDefinitionEditor
        environmentId={laptop}
        file={props.file}
        away={null}
        isExisting={props.isExisting}
        onOpen={vi.fn()}
        actions={actions}
      />
    </div>
  );
}

const seed = () => {
  state.files = [file("release.ts", ["release@2", "publish@1", "release@1"])];
  state.asked = [];
};

it("names every workflow a file takes with it before it is deleted", async () => {
  seed();
  await using screen = await render(<Editor file="release.ts" isExisting />);
  await screen.getByRole("button", { name: /^Delete/ }).click();
  expect(state.asked).toEqual([
    "Delete release.ts? What it defines can no longer be started: release, publish.",
  ]);
});

it("says in the app's words that runs still need a version", async () => {
  seed();
  const neededBy = { workflow: "release", version: 2, runs: 3 };
  state.files = [
    { ...file("release.ts", ["release@2"]), problems: [{ message: "release@2 is…", neededBy }] },
  ];
  await using screen = await render(<Editor file="release.ts" isExisting />);
  await expect
    .element(screen.getByText(/^3 unfinished runs of “release” still need its version 2\./))
    .toBeVisible();
});

it("says that a workflow's file is gone, and keeps the one open when it goes", async () => {
  seed();
  await using screen = await render(<Editor file="old.ts" isExisting />);
  await expect.element(screen.getByText("This file is no longer there")).toBeVisible();
  // Among the files, a name that is not there is a new file.
  await screen.rerender(<Editor key="new" file="new.ts" isExisting={false} />);
  await expect.element(screen.getByText(/my-workflow/)).toBeInTheDocument();

  await screen.rerender(<Editor key="open" file="release.ts" isExisting />);
  await expect.element(screen.getByText(/what it does/)).toBeInTheDocument();
  state.files = [];
  await screen.rerender(<Editor key="open" file="release.ts" isExisting />);
  await expect.element(screen.getByText("This file is no longer there")).not.toBeInTheDocument();
});
