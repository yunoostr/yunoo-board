import { withDesignOperations } from "@yunoo/client-runtime/state/design";
import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import {
  type DesignElement,
  type DesignOperation,
  EnvironmentId,
  ProjectId,
  ThreadId,
} from "@yunoo/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { ToastProvider } from "~/components/ui/toast";

import { type Drawn, fileOf } from "../../../../test/designFile";
import { render } from "../../../../test/render";
import type { SentComments } from "@yunoo/client-runtime/state/design-comments";
import { DesignEditor } from "../DesignEditor";

interface Sent {
  readonly input: Pick<SentComments, "commandId" | "threadId"> & {
    readonly dispatchMode: string;
    readonly message: Pick<SentComments, "text"> & {
      readonly context: Pick<SentComments, "records">;
    };
  };
}
const server = vi.hoisted(() => ({ startTurn: null as unknown }));
const startTurn = vi.fn<(sent: Sent) => Promise<unknown>>();
server.startTurn = startTurn;
vi.mock("~/state/entities", async (original) => ({
  ...(await original<object>()),
  useThreadShell: () => ({
    source: { botId: "colette" },
    runtimeMode: "full-access",
    interactionMode: "default",
  }),
}));
vi.mock("~/state/bots", async (original) => ({
  ...(await original<object>()),
  useBotsOf: () => ({
    bots: [
      {
        id: "colette",
        name: "Colette",
        picture: { kind: "yunoo", color: "pink", accessory: "none" },
      },
    ],
  }),
}));
vi.mock("~/state/use-orchestration-command", () => ({
  useOrchestrationCommand: () => server.startTurn,
}));

const track = (x: number, name: string, idea: string | null, more = {}) => ({
  x,
  y: 0,
  width: 240,
  height: 200,
  name,
  fills: { base: { order: "a0", kind: "solid", color: "#ffffff" } },
  ...(idea !== null && { track: idea }),
  ...more,
});
type Rows = ReadonlyArray<Drawn>;
// Drawn in another order than they are seen in.
const TRACKS: Rows = [
  ["stripes", "page", "frame", track(300, "Stripes", "Bands of glaze, one color each.")],
  ["bowl", "page", "frame", track(0, "The big bowl", "One picture, all the page.")],
  ["hands", "page", "frame", track(600, "Hands at work", "The people before the pots.")],
  ["clay", "stripes", "rectangle", { x: 20, y: 20, width: 60, height: 60, name: "Clay" }],
  ["notes", "page", "frame", track(900, "Notes", null)],
];

const sent = vi.fn<(operations: ReadonlyArray<DesignOperation>) => void>();
let files = 0;
function Edited({
  rows,
  fileKey,
  readOnly,
}: {
  readonly rows: Rows;
  readonly fileKey: string;
  readonly readOnly: boolean;
}) {
  const [elements, setElements] = useState<ReadonlyMap<string, DesignElement>>(() =>
    fileOf(...rows),
  );
  const environmentId = EnvironmentId.make(fileKey);
  const threadId = ThreadId.make("thread");
  return (
    <ToastProvider>
      <div style={{ display: "flex", width: 1250, height: 640 }}>
        <DesignEditor
          environmentId={environmentId}
          fileKey={fileKey}
          design={{
            file: { format: 3, revision: 7, elements, batches: [] },
            elements,
            failure: null,
            error: null,
            refresh: () => {},
            change: (operations) => {
              sent(operations);
              setElements((now) => withDesignOperations(now, operations));
            },
            canUndo: false,
            canRedo: false,
            turn: () => null,
          }}
          readOnly={readOnly}
          maximized
          onToggleMaximized={() => {}}
          history={{ button: null, isLooking: false }}
          messages={{
            design: { type: "project", projectId: ProjectId.make("pottery") },
            threadId,
            draftTarget: scopeThreadRef(environmentId, threadId),
            canPointAt: !readOnly,
          }}
        />
      </div>
    </ToastProvider>
  );
}
async function open(rows: Rows = TRACKS, readOnly = false) {
  sent.mockClear();
  startTurn.mockReset();
  startTurn.mockResolvedValue(AsyncResult.success({}));
  await page.viewport(1280, 720);
  const screen = await render(
    <Edited rows={rows} fileKey={`tracks-${++files}`} readOnly={readOnly} />,
  );
  await expect.poll(() => onPage("bowl")).not.toBeNull();
  return screen;
}
const onPage = (id: string) =>
  document.querySelector<HTMLElement>(`[role="application"] [data-design-element="${id}"]`);
const marks = () =>
  [...document.querySelectorAll("[data-design-track]")].map((mark) =>
    mark.getAttribute("data-design-track"),
  );
const button = (name: string | RegExp) => page.getByRole("button", { name, exact: true });
const field = () => page.getByRole("textbox", { name: "Ask Colette about these tracks" });

it("says under each track what it is, and keeps one, which leaves the others in the history", async () => {
  await using _ = await open();
  expect(marks()).toEqual(["bowl", "stripes", "hands"]);
  const mark = document.querySelector<HTMLElement>('[data-design-track="stripes"]')!;
  const caption = page.elementLocator(mark);
  await expect.element(caption.getByText("Stripes", { exact: true })).toBeVisible();
  await expect.element(caption.getByText("Bands of glaze, one color each.")).toBeVisible();
  // Under its own frame, and no wider.
  const [frame, under] = [onPage("stripes")!, mark].map((each) => each.getBoundingClientRect());
  expect(under!.top).toBeGreaterThan(frame!.bottom);
  expect(Math.abs(under!.left - frame!.left)).toBeLessThan(1);
  expect(Math.abs(under!.width - frame!.width)).toBeLessThan(1);

  await button("Keep Stripes").click();
  await expect.poll(marks).toEqual([]);
  await expect.element(page.getByText("What left the page is in the history.")).toBeVisible();
  // In one change, so one undo brings all of it back.
  expect(sent).toHaveBeenCalledTimes(1);
  const [operations] = sent.mock.calls[0]!;
  expect(operations.map(({ type, id }) => [type, id]).toSorted()).toEqual([
    ["delete", "bowl"],
    ["delete", "hands"],
    ["update", "stripes"],
  ]);
  expect(onPage("clay")).not.toBeNull();
  expect(onPage("notes")).not.toBeNull();
  await expect.element(field()).not.toBeInTheDocument();
  await expect.element(page.getByRole("application")).toHaveFocus();
});

it("shows the others beside a track that came out badly, and leaves a locked one in place", async () => {
  await using _ = await open([
    ["bowl", "page", "frame", track(0, "The big bowl", "One picture, all the page.")],
    // Neither a name, nor an idea, nor anything in it.
    ["failed", "page", "frame", { x: 300, y: 0, width: 240, height: 200, track: "" }],
    ["hands", "page", "frame", track(600, "Hands at work", "The people.", { locked: true })],
  ]);
  expect(marks()).toEqual(["bowl", "failed", "hands"]);
  await expect.element(button("Keep Untitled")).toBeVisible();
  await button("Keep The big bowl").click();
  await expect.poll(marks).toEqual([]);
  const [operations] = sent.mock.calls[0]!;
  expect(operations.filter(({ type }) => type === "delete").map(({ id }) => id)).toEqual([
    "failed",
  ]);
  expect(onPage("hands")).not.toBeNull();
});

it("offers no choice of one alone, nor to who only looks", async () => {
  {
    await using _ = await open(TRACKS.filter(([id]) => id === "bowl" || id === "notes"));
    expect(marks()).toEqual([]);
    await expect.element(field()).not.toBeInTheDocument();
  }
  await using _ = await open(TRACKS, true);
  expect(marks()).toEqual(["bowl", "stripes", "hands"]);
  await expect.element(button(/^Keep/)).not.toBeInTheDocument();
  await expect.element(field()).not.toBeInTheDocument();
});

it("asks the bot to mix tracks, which the message names from left to right", async () => {
  await using _ = await open();
  startTurn.mockResolvedValueOnce(AsyncResult.failure(Cause.interrupt()));
  await field().fill("The colors of the first with the bands of the second");
  await userEvent.keyboard("{Enter}");
  await expect.element(page.getByText("The server has not answered")).toBeVisible();
  // Its words are still there, and the very same message goes again.
  await expect.element(field()).toHaveValue("The colors of the first with the bands of the second");
  await button("Send").click();
  await expect.element(field()).toHaveValue("");
  await expect.element(page.getByText("Sent to Colette")).toBeVisible();
  expect(startTurn).toHaveBeenCalledTimes(2);
  const [first, second] = startTurn.mock.calls.map(([{ input }]) => input);
  expect(second).toEqual(first);
  expect(first!.dispatchMode).toBe("queue");
  const { text, context } = first!.message;
  expect(context.records.map(({ elementId }) => elementId)).toEqual(["bowl", "stripes", "hands"]);
  expect(text).toMatch(/^About these tracks, from left to right: .*bowl.*Stripes.*Hands/);
  expect(text.endsWith("\n\nThe colors of the first with the bands of the second")).toBe(true);
  expect(sent).not.toHaveBeenCalled();
});

it("opens with tall tracks and what is under them in sight, and offers nothing too small to press", async () => {
  await using _ = await open(
    TRACKS.map(([id, parent, type, props]) => [
      id,
      parent,
      type,
      parent === "page" ? { ...props, height: 520 } : props,
    ]),
  );
  const keep = button("Keep Stripes");
  await expect.element(keep).toBeVisible();
  const [under, over] = [keep.element(), field().element()].map((each) =>
    each.getBoundingClientRect(),
  );
  expect(under!.bottom).toBeLessThanOrEqual(over!.top);

  await page.getByRole("application").click({ position: { x: 5, y: 5 } });
  for (let press = 0; press < 4; press += 1) await userEvent.keyboard("-");
  await expect.element(keep).not.toBeInTheDocument();
});
