import { EnvironmentId, type WorkflowDefinitionFiles } from "@yunoo/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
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
  sent: [] as Array<unknown>,
  /** What the file holds when a save comes. */
  onDisk: "",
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
// As the server does: a save is refused when the file is not what it starts from.
vi.mock(import("../../state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: (() => (value: { readonly input: { readonly from?: string } }) => {
    state.sent.push(value.input);
    const isStale = value.input.from !== state.onDisk;
    return Promise.resolve(
      AsyncResult.success({
        changed: !isStale,
        problems: [],
        ...(isStale ? { onDisk: state.onDisk } : {}),
      }),
    );
  }) as never,
}));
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

function Editor(props: {
  readonly file: string;
  readonly isExisting: boolean;
  /** Another one reads the files again. */
  readonly turn?: number;
}) {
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
        below={props.turn}
      />
    </div>
  );
}

const seed = () => {
  state.files = [file("release.ts", ["release@2", "publish@1", "release@1"])];
  state.asked = [];
  state.sent = [];
  state.onDisk = "";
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

it("keeps the text of a file deleted on disk, says so, and puts it back if asked", async () => {
  seed();
  const release = state.files[0]!;
  const text = release.source;
  state.onDisk = text;
  await using screen = await render(<Editor file="release.ts" isExisting={false} />);
  const save = screen.getByRole("button", { name: "Save", exact: true });
  await expect.element(save).toBeDisabled();
  const deleted = screen.getByText(/^This file was deleted from the disk, or renamed\./);
  let turn = 0;
  const goes = async (files: typeof state.files) => {
    state.files = files;
    state.onDisk = files[0]?.source ?? "";
    turn += 1;
    await screen.rerender(<Editor file="release.ts" isExisting={false} turn={turn} />);
  };

  await goes([]);
  await expect.element(deleted).toBeVisible();
  await expect.element(screen.getByText(text)).toBeInTheDocument();
  await expect
    .element(screen.getByRole("button", { name: /^Load the file/ }))
    .not.toBeInTheDocument();
  // Put back by someone else, there is nothing left to say.
  await goes([release]);
  await expect.element(deleted).not.toBeInTheDocument();
  await expect.element(save).toBeDisabled();

  await goes([]);
  await save.click();
  await expect.element(deleted).not.toBeInTheDocument();
  expect(state.sent).toEqual([{ name: "release.ts", source: text, from: "" }]);
});

it("keeps what was written when the file changed on disk, and replaces that change if asked", async () => {
  seed();
  state.onDisk = "// written by an agent";
  await using screen = await render(<Editor file="new.ts" isExisting={false} />);
  await expect.element(screen.getByText(/my-workflow/)).toBeInTheDocument();
  const save = screen.getByRole("button", { name: "Save", exact: true });
  await save.click();
  await expect.element(screen.getByText(/^Not saved: the file changed on disk/)).toBeVisible();
  await expect.element(screen.getByText(/my-workflow/)).toBeInTheDocument();
  await save.click();
  await expect.element(screen.getByText(/^Not saved/)).not.toBeInTheDocument();
  expect(state.sent).toMatchObject([
    { name: "new.ts", from: "" },
    { name: "new.ts", from: "// written by an agent" },
  ]);
});
