import { createMemoryHistory } from "@tanstack/react-router";
import { scopeProjectRef, scopeThreadRef } from "@yunoo/client-runtime/environment";
import {
  type DesignElement,
  DesignElementId,
  type DesignEvent,
  NodeId,
  type OrchestrationV2Command,
  type OrchestrationV2TurnItem,
  RuntimeRequestId,
  ThreadId,
  TurnItemId,
} from "@yunoo/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@yunoo/contracts/settings";
import type * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { AppRoot } from "~/AppRoot";
// The route loads both lazily; importing them here keeps their first transform out of the timeout.
import "~/components/ChatView";
import "./DesignPanel";
import { expandBotWait } from "~/botWaitPanelStore";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { useRightPanelStore } from "~/rightPanelStore";
import { getRouter } from "~/router";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { ASKER, serveBotTeam } from "../../../test/botTeam";
import {
  dispatchedCommands,
  ENVIRONMENT_ID,
  type FakeDriver,
  type FakeThread,
  installFakeEnvironment,
  PROJECT_ID,
  rejectPendingCommand,
  serveStream,
  threadWithHistory,
} from "../../../test/fakeEnvironment";
import { render } from "../../../test/render";
import { type DesignConversation, DesignConversationContext } from "./designConversation";
import { DesignWelcome } from "./DesignWelcome";

// The socket is the only fake layer.
vi.mock(
  "../../../../../packages/client-runtime/src/connection/driver.ts",
  async (importOriginal) => {
    const [actual, { fakeDriver }, Layer] = await Promise.all([
      importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
      import("../../../test/fakeEnvironment"),
      import("effect/Layer"),
    ]);
    return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
  },
);
vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));
vi.mock(import("@yunoo/client-runtime/state/design-availability"), () => ({
  designAvailability: () => "on" as const,
}));

const element = (id: string, parentId: string | null, name: string): DesignElement => ({
  id: DesignElementId.make(id),
  parentId: parentId === null ? null : DesignElementId.make(parentId),
  order: "a0",
  type: parentId === null ? "page" : "frame",
  version: 1,
  props: parentId === null ? { name } : { name, x: -100, y: -100, width: 200, height: 200 },
});
const emptyPage = element("page", null, "Home");
const frame = element("frame", "page", "Screen");

/** The thread, whose bot now waits for an answer. */
function asking(thread: FakeThread): FakeThread {
  const requestId = RuntimeRequestId.make("question");
  return {
    ...thread,
    runtimeRequests: [
      {
        id: requestId,
        nodeId: NodeId.make("question-node"),
        providerTurnId: null,
        nativeRequestRef: null,
        kind: "user_input",
        status: "pending",
        responseCapability: { type: "message" },
        createdAt: DateTime.makeUnsafe("2026-03-17T19:12:28.000Z"),
        resolvedAt: null,
      },
    ],
    items: [
      ...thread.items,
      {
        ...thread.items.at(-1),
        id: TurnItemId.make("question-item"),
        ordinal: thread.items.length,
        type: "user_input_request",
        requestId,
        questions: [
          {
            id: "colour",
            header: "Colour",
            question: "Which colour do you want?",
            options: [
              { label: "Blue", description: "Like the sea" },
              { label: "Red", description: "Like a poppy" },
            ],
          },
        ],
      } as OrchestrationV2TurnItem,
    ],
  };
}

/** Léa's thread, over whose message field Marin's question stands. */
function waitingTeam(requestId: string) {
  expandBotWait({ environmentId: ENVIRONMENT_ID, threadId: ASKER });
  const team = serveBotTeam();
  team.ask({ marin: "Find a printer" });
  team.say("said", "I asked the team.");
  const ask = () =>
    team.botAsks("marin", requestId, [
      {
        id: "q1",
        header: "Question",
        question: "Should the paper count?",
        options: [
          { label: "Yes", description: "Yes" },
          { label: "No", description: "No" },
        ],
      },
    ]);
  return { threads: team.threads, ask, isAnswered: () => team.botAsks("marin", requestId, null) };
}

/** Goes to the field for an answer of one's own. */
async function writeToMarin(team: ReturnType<typeof waitingTeam>) {
  team.ask();
  const field = page.getByRole("textbox", { name: "Another answer, for Marin" });
  await field.click();
  await expect.element(field).toHaveFocus();
  expect(isInDesign()).toBe(true);
  return field;
}

const isAnswer = (command: OrchestrationV2Command) => command.type === "runtime-request.respond";
const isTurn = (command: OrchestrationV2Command) => JSON.stringify(command).includes('"text"');

/** Opens a thread with its design, which covers the conversation unless `isBeside`. */
async function open(
  threadId: string,
  {
    elements = [emptyPage],
    isBeside = false,
    isHeld = false,
    given = (thread) => thread,
    team,
    isNew = false,
    hasContextStrip = false,
    others = [],
  }: {
    readonly elements?: ReadonlyArray<DesignElement>;
    readonly isBeside?: boolean;
    readonly isHeld?: boolean;
    readonly given?: (thread: FakeThread) => FakeThread;
    /** Opens the thread that asked them, whatever `threadId` says. */
    readonly team?: ReturnType<typeof waitingTeam>;
    /** Opens a new conversation of the project instead, which waits for its first message. */
    readonly isNew?: boolean;
    /** Keeps the folder and the branch under the message field in a started thread. */
    readonly hasContextStrip?: boolean;
    /** More threads of the project, without a design in sight. */
    readonly others?: ReadonlyArray<FakeThread>;
  } = {},
) {
  await page.viewport(1600, 1000);
  await using stack = new AsyncDisposableStack();
  const threads = team?.threads() ?? [given(threadWithHistory(threadId, 1)), ...others];
  const thread = threads[0]!;
  const draftId = DraftId.make(`draft-${threadId}`);
  const newId = ThreadId.make(`new-${threadId}`);
  if (isNew) {
    useComposerDraftStore
      .getState()
      .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, {
        threadId: newId,
      });
  }
  const ref = scopeThreadRef(ENVIRONMENT_ID, isNew ? newId : thread.id);
  // The threads share a project, so its design would stay from one test to the next.
  stack.defer(() => appAtomRegistry.reset());
  // Two tests can open the same thread, which keeps its panel as it was.
  stack.defer(() => useRightPanelStore.getState().setMaximized(ref, false));
  stack.use(
    installFakeEnvironment(threads, {
      acceptCommands: true,
      holdCommand: (command) => isHeld && (isTurn(command) || isAnswer(command)),
    }),
  );
  const file = stack.use(
    serveStream<DesignEvent>("design.subscribe", () => [
      { type: "snapshot", format: 1, revision: 1, elements, first: true, last: true },
    ]),
  );
  stack.use(serveStream("design.bots", () => []));
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    persistComposerContextStrip: hasContextStrip,
  });
  const router = getRouter(
    createMemoryHistory({
      initialEntries: [isNew ? `/draft/${draftId}` : `/${ENVIRONMENT_ID}/${thread.id}`],
    }),
  );
  await router.load();
  stack.use(await render(<AppRoot router={router} />, { router: false }));
  await expect
    .element(
      isNew
        ? page.getByTestId("composer-editor")
        : page.getByText(team ? "I asked the team." : `Answer 0 for ${threadId}.`),
    )
    .toBeVisible();
  useRightPanelStore.getState().open(ref, "design");
  if (!isBeside) useRightPanelStore.getState().setMaximized(ref, true);
  await expect.element(page.getByRole("application")).toBeVisible();
  const app = stack.move();
  let revision = 1;
  return {
    [Symbol.asyncDispose]: () => app.disposeAsync(),
    goTo: (id: ThreadId) => router.history.push(`/${ENVIRONMENT_ID}/${id}`),
    showConversation: () => useRightPanelStore.getState().setMaximized(ref, false),
    coverConversation: () => useRightPanelStore.getState().setMaximized(ref, true),
    change: (change: Partial<Extract<DesignEvent, { type: "changed" }>>) => {
      revision += 1;
      file.push({
        type: "changed",
        revision,
        batchId: `batch-${revision}`,
        by: { type: "owner" },
        at: "2026-03-17T19:12:28.000Z",
        elements: [],
        deleted: [],
        ...change,
      });
    },
  };
}

const question = page.getByRole("heading", { name: "What shall we draw?" });
const starter = (name: RegExp) => page.getByRole("button", { name });
const composers = () => [...document.querySelectorAll("[data-chat-composer-stack]")];
const isInDesign = () => composers()[0]?.closest("[data-design-panel]") !== null;
const editor = () => composers()[0]!.querySelector<HTMLElement>("[contenteditable=true]")!;
const written = () => editor().innerText.replaceAll("\u00a0", " ").trim();
/** Types once the box has moved, before anything else can happen on the page. */
const typeOnceMoved = (text: string) =>
  new Promise<void>((resolve) => {
    const before = isInDesign();
    const type = () => {
      document.execCommand("insertText", false, text);
      resolve();
    };
    const moves = new MutationObserver(() => {
      if (isInDesign() === before) return;
      moves.disconnect();
      queueMicrotask(type);
    });
    moves.observe(document.body, { childList: true, subtree: true });
  });
/** Safari has no `moveBefore`. */
function withoutMoveBefore() {
  const { moveBefore } = Element.prototype;
  Reflect.deleteProperty(Element.prototype, "moveBefore");
  return {
    [Symbol.dispose]: () => {
      Element.prototype.moveBefore = moveBefore;
    },
  };
}
const turns = () => dispatchedCommands().filter(isTurn);

it("sends what is asked in an empty design to the thread, once", async () => {
  await using _ = await open("thread-ask");
  await expect.element(question).toBeVisible();
  expect(composers()).toHaveLength(1);
  expect(isInDesign()).toBe(true);

  await starter(/^A diagram/).click();
  await expect.poll(written).toBe("In Design, draw a diagram with shapes and arrows:");
  expect(turns()).toEqual([]);
  // Another one takes the place of the first, since nothing was added to it.
  await starter(/^A website/).click();
  await expect.poll(written).toBe("In Design, draw a website for computer and phone:");
  await expect.poll(() => document.activeElement).toBe(editor());
  await userEvent.keyboard("a bakery");
  await starter(/^A diagram/).click();
  await expect
    .poll(written)
    .toBe(
      "In Design, draw a website for computer and phone: a bakery In Design, draw a diagram with shapes and arrows:",
    );

  await expect.poll(() => document.activeElement).toBe(editor());
  await userEvent.keyboard("{Enter}");
  await expect.poll(written).toBe("");
  expect(turns()).toHaveLength(1);
  expect(JSON.stringify(turns()[0])).toContain("a bakery");
});

it("keeps the draft and says why when the request is refused", async () => {
  await using _ = await open("thread-refused", { isHeld: true });
  await starter(/^An app screen/).click();
  await expect.poll(() => document.activeElement).toBe(editor());
  await userEvent.keyboard("weather{Enter}");
  await expect.poll(() => turns().length).toBe(1);
  await rejectPendingCommand("The disk is full.");
  await expect.element(page.getByText("The disk is full.")).toBeVisible();
  await expect.poll(written).toBe("In Design, draw an app screen: weather");
  await expect.element(question).toBeVisible();
  expect(isInDesign()).toBe(true);
});

it("leaves for good with the first element, but not under someone's words", async () => {
  await using design = await open("thread-leave");
  await expect.element(question).toBeVisible();
  const box = editor();
  await userEvent.click(box);
  await userEvent.keyboard("With a bl");
  const before = box.getBoundingClientRect();
  design.change({ elements: [frame] });

  await expect.element(question).not.toBeInTheDocument();
  expect(document.activeElement).toBe(box);
  expect(box.getBoundingClientRect()).toEqual(before);
  await userEvent.keyboard("ue title");

  await page.getByRole("button", { name: "Hand" }).click();
  await expect.poll(isInDesign).toBe(false);
  design.change({ deleted: [frame.id] });
  await expect.element(page.getByText(/^Nothing on this page yet/)).toBeVisible();
  expect(isInDesign()).toBe(false);

  design.showConversation();
  await expect.element(page.getByText("With a blue title")).toBeVisible();
  expect(editor()).toBe(box);
});

it("stays under an answer that is being written", async () => {
  await using design = await open("thread-answer", { given: asking });
  await expect.element(page.getByText("Which colour do you want?")).toBeVisible();
  await userEvent.click(editor());
  await userEvent.keyboard("Teal, li");
  design.change({ elements: [frame] });
  await expect.element(question).not.toBeInTheDocument();
  await userEvent.keyboard("ke the sea");
  expect(isInDesign()).toBe(true);
  expect(written()).toBe("Teal, like the sea");

  await page.getByRole("button", { name: "Hand" }).click();
  await expect.poll(isInDesign).toBe(false);
});

it.each([
  { words: "With a blue title", staysAfter: true },
  { words: "", staysAfter: false },
])("stays while a menu of the composer is open, with '$words'", async ({ words, staysAfter }) => {
  await using design = await open(`thread-menu-${words.length}`);
  await userEvent.click(editor());
  if (words !== "") await userEvent.keyboard(words);
  await page.getByRole("button", { name: /GPT/ }).click();
  const menu = page.getByRole("listbox");
  await expect.element(menu).toBeVisible();
  await expect.poll(() => document.activeElement?.closest("[data-design-panel]")).toBeNull();
  design.change({ elements: [frame] });
  await expect.element(question).not.toBeInTheDocument();
  expect(isInDesign()).toBe(true);
  await expect.element(menu).toBeVisible();

  await userEvent.keyboard("{Escape}");
  await expect.element(menu).not.toBeInTheDocument();
  await expect.poll(isInDesign).toBe(staysAfter);
});

it("stays with an image that has no words yet", async () => {
  await using design = await open("thread-image");
  await userEvent.click(editor());
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 8;
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done));
  const data = new DataTransfer();
  data.items.add(new File([blob!], "sketch.png", { type: "image/png" }));
  editor().dispatchEvent(
    new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
  );
  await expect.element(page.getByRole("img", { name: "sketch.png" })).toBeVisible();
  design.change({ elements: [frame] });
  await expect.element(question).not.toBeInTheDocument();
  expect(isInDesign()).toBe(true);
  expect(document.activeElement).toBe(editor());
});

it("shows why a request was refused when a drawing came while it was sent", async () => {
  await using design = await open("thread-late-refusal", { isHeld: true });
  await userEvent.click(editor());
  await userEvent.keyboard("a bakery{Enter}");
  await expect.poll(() => turns().length).toBe(1);
  design.change({ elements: [frame] });
  await expect.element(question).not.toBeInTheDocument();
  await rejectPendingCommand("The disk is full.");
  await expect.element(page.getByText("The disk is full.")).toBeVisible();
  await expect.poll(written).toBe("a bakery");
  expect(isInDesign()).toBe(true);
});

it("stays under an answer to a bot that waits, until it has gone", async () => {
  const team = waitingTeam("wait-1");
  await using design = await open(ASKER, { team, isHeld: true });
  const field = await writeToMarin(team);
  await userEvent.keyboard("Only for the la");
  design.change({ elements: [frame] });
  await expect.element(question).not.toBeInTheDocument();
  await userEvent.keyboard("rge one");
  await expect.element(field).toHaveValue("Only for the large one");
  expect(isInDesign()).toBe(true);

  // An answer counts once its question has stood there for a moment.
  const answers = () => dispatchedCommands().filter(isAnswer).length;
  const send = async () => {
    await userEvent.keyboard("{Enter}");
    return answers();
  };
  await expect.poll(send).toBe(1);
  await rejectPendingCommand("The provider is gone.");
  await expect.element(page.getByText(/The provider is gone\./)).toBeVisible();
  await expect.element(field).toHaveValue("Only for the large one");
  expect(isInDesign()).toBe(true);

  await field.click();
  await expect.poll(send).toBe(2);
  expect(isInDesign()).toBe(true);
  team.isAnswered();
  await expect.poll(isInDesign).toBe(false);
});

it("goes when the answer to a bot that waits is not begun", async () => {
  const team = waitingTeam("wait-2");
  await using design = await open(ASKER, { team });
  await writeToMarin(team);
  design.change({ elements: [frame] });
  await expect.element(question).not.toBeInTheDocument();
  await expect.poll(isInDesign).toBe(false);
});

it.each([
  { where: "a new conversation", given: { isNew: true } },
  { where: "a thread that keeps its folder in sight", given: { hasContextStrip: true } },
])("leaves an empty box in $where, whatever its menus are set to", async ({ given }) => {
  await using design = await open(given.isNew ? "thread-first" : "thread-strip", given);
  await expect.element(question).toBeVisible();
  // The folder and the branch keep their choice in a field nobody sees.
  const chosen = () =>
    [...composers()[0]!.querySelectorAll("input")].filter(({ value }) => value !== "").length;
  await expect.poll(chosen).toBeGreaterThan(0);
  await userEvent.click(editor());
  expect(isInDesign()).toBe(true);
  design.change({ elements: [frame] });
  await expect.element(question).not.toBeInTheDocument();
  await expect.poll(isInDesign).toBe(false);
  design.change({ deleted: [frame.id] });
  await expect.element(page.getByText(/^Nothing on this page yet/)).toBeVisible();
  await expect.element(question).not.toBeInTheDocument();
});

it("stays out of the way of a text written on the canvas", async () => {
  await using _ = await open("thread-text");
  await expect.element(question).toBeVisible();
  await page.getByRole("button", { name: "Text", exact: true }).click();
  await page.getByRole("application").click({ position: { x: 700, y: 450 } });
  const text = page.getByRole("application").getByRole("textbox");
  await expect.element(text).toHaveFocus();
  await userEvent.keyboard("Hello");
  await expect.element(text).toHaveValue("Hello");
  await expect.element(question).not.toBeInTheDocument();
  // Nothing saves it here, and what is not saved yet outlives the panel: the next tests would show it.
  await userEvent.clear(text);
});

it("leaves the composer in a conversation that is in sight", async () => {
  await using _ = await open("thread-beside", { isBeside: true });
  await expect.element(question).toBeVisible();
  expect(isInDesign()).toBe(false);
  await starter(/^A poster/).click();
  await expect.poll(written).toBe("In Design, draw a poster or a logo:");
  expect(composers()).toHaveLength(1);
});

it.each([{ isSent: true }, { isSent: false }])(
  "leaves for good beside the conversation, sent: $isSent",
  async ({ isSent }) => {
    await using design = await open(`thread-beside-${isSent}`, { isBeside: true });
    await expect.element(question).toBeVisible();
    await userEvent.click(editor());
    await userEvent.keyboard(isSent ? "a bakery{Enter}" : "a bakery");
    if (isSent) await expect.poll(() => turns().length).toBe(1);
    design.change({ elements: [frame] });
    await expect.element(question).not.toBeInTheDocument();
    design.change({ deleted: [frame.id] });
    await expect.element(page.getByText(/^Nothing on this page yet/)).toBeVisible();
    await expect.element(question).not.toBeInTheDocument();
    expect(document.activeElement).toBe(editor());
  },
);

it("holds the box after it came in the middle of a sentence, until it goes back", async () => {
  await using design = await open("thread-across", { isBeside: true });
  await expect.element(question).toBeVisible();
  await userEvent.click(editor());
  await userEvent.keyboard("With a bl");
  design.coverConversation();
  await expect.poll(isInDesign).toBe(true);
  await expect.poll(() => document.activeElement).toBe(editor());
  design.change({ elements: [frame] });
  await expect.element(question).not.toBeInTheDocument();
  expect(isInDesign()).toBe(true);
  await userEvent.keyboard("ue ti");

  design.showConversation();
  await expect.poll(isInDesign).toBe(false);
  await expect.poll(() => document.activeElement).toBe(editor());
  await userEvent.keyboard("tle");
  expect(written()).toBe("With a blue title");
  design.change({ deleted: [frame.id] });
  await expect.element(page.getByText(/^Nothing on this page yet/)).toBeVisible();
  design.coverConversation();
  await expect.element(page.getByText(/^Nothing on this page yet/)).toBeVisible();
  expect(isInDesign()).toBe(false);
});

it.each([
  { what: "the caret", select: "", typed: "tle", text: "With a blue title" },
  {
    what: "the caret, in a browser that cannot move a focused element,",
    isOldBrowser: true,
    select: "",
    typed: "tles",
    text: "With a blue titles",
  },
  {
    what: "a selection",
    select: "{Shift>}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{ArrowLeft}{/Shift}",
    typed: "box",
    text: "With a blbox",
  },
])("keeps $what for a key that comes as soon as the box has moved", async (back) => {
  using _browser = back.isOldBrowser === true ? withoutMoveBefore() : null;
  await using design = await open(`thread-fast-${back.typed}`, { isBeside: true });
  await expect.element(question).toBeVisible();
  await userEvent.click(editor());
  await userEvent.keyboard("With a bl");
  const isTypedInDesign = typeOnceMoved("ue ti");
  design.coverConversation();
  await isTypedInDesign;
  expect(isInDesign()).toBe(true);
  await expect.poll(written).toBe("With a blue ti");

  if (back.select !== "") await userEvent.keyboard(back.select);
  const isTypedBack = typeOnceMoved(back.typed);
  design.showConversation();
  await isTypedBack;
  expect(isInDesign()).toBe(false);
  await expect.poll(written).toBe(back.text);
});

it.each([
  { what: "the caret", isOldBrowser: false, select: "", text: "Teal, like the sea" },
  {
    what: "a selection",
    isOldBrowser: false,
    select: "{Shift>}{ArrowLeft}{ArrowLeft}{/Shift}",
    text: "Teal, ke the sea",
  },
  {
    what: "the caret of an old browser",
    isOldBrowser: true,
    select: "",
    text: "Teal, like the sea",
  },
])("keeps $what under a question, whose hint stays the same", async (move) => {
  using _browser = move.isOldBrowser ? withoutMoveBefore() : null;
  await using design = await open(`thread-hint-${move.what}`, { given: asking });
  await expect.element(question).toBeVisible();
  await userEvent.click(editor());
  await userEvent.keyboard(`Teal, li${move.select}`);
  design.showConversation();
  await expect.poll(isInDesign).toBe(false);
  await userEvent.keyboard("ke the");
  await expect.poll(written).toBe(move.text.replace(" sea", ""));
  design.coverConversation();
  await expect.poll(isInDesign).toBe(true);
  await userEvent.keyboard(" sea");
  await expect.poll(written).toBe(move.text);
});

it.each([
  { browser: "this browser", isOld: false },
  { browser: "an old browser", isOld: true },
])(
  "keeps the caret in the answer to a bot that waits when the box moves in $browser",
  async (on) => {
    using _browser = on.isOld ? withoutMoveBefore() : null;
    const team = waitingTeam(`wait-move-${on.isOld}`);
    await using design = await open(ASKER, { team });
    await expect.element(question).toBeVisible();
    const field = await writeToMarin(team);
    await userEvent.keyboard("Only it{ArrowLeft}{ArrowLeft}");
    design.showConversation();
    await expect.poll(isInDesign).toBe(false);
    await userEvent.keyboard("if ");
    await expect.element(field).toHaveValue("Only if it");
    design.coverConversation();
    await expect.poll(isInDesign).toBe(true);
    await userEvent.keyboard("we need ");
    await expect.element(field).toHaveValue("Only if we need it");
  },
);

it("draws a waited question in one place, and what did not leave when it closes", async () => {
  const team = waitingTeam("wait-closed");
  await using design = await open(ASKER, { team });
  const field = await writeToMarin(team);
  await userEvent.keyboard("Only the large one");
  const cards = () => document.querySelectorAll("[data-question-card]").length;
  expect(cards()).toBe(1);
  design.showConversation();
  await expect.poll(isInDesign).toBe(false);
  await expect.poll(cards).toBe(1);
  await expect.element(field).toHaveFocus();
  design.coverConversation();
  await expect.poll(isInDesign).toBe(true);
  await expect.poll(cards).toBe(1);

  team.isAnswered();
  const kept = page.getByText("Only the large one");
  await expect.element(kept).toBeVisible();
  expect(kept.element().closest("[data-design-panel]")).not.toBeNull();
  const line = kept.element().closest<HTMLElement>("[data-covered-asks] > div")!;
  expect(line.innerText).toContain("Marin no longer waits for your answer");
  await userEvent.click(line.querySelector("button")!);
  await expect.poll(() => line.innerText).toContain("Should the paper count?");
  design.showConversation();
  await expect
    .poll(() => kept.elements().map((one) => one.closest("[data-design-panel]")))
    .toEqual([null]);
  const row = kept.element().closest<HTMLElement>("[data-question-row]")!;
  const erase = [...row.querySelectorAll("button")].find((one) => one.innerText === "Erase")!;
  await userEvent.click(erase);
  await expect.element(kept).not.toBeInTheDocument();
});

it("shows a bot's question over the design in a narrow window", async () => {
  await using _ = await open("thread-narrow", { given: asking, isBeside: true });
  const field = page.getByRole("textbox", { name: "Another answer" });
  await field.click();
  await userEvent.keyboard("Teal{ArrowLeft}");
  await page.viewport(800, 900);
  await expect.poll(isInDesign).toBe(true);
  await userEvent.keyboard("!");
  await expect.element(field).toHaveValue("Tea!l");
  await page.viewport(1600, 1000);
  await expect.poll(isInDesign).toBe(false);
  await userEvent.keyboard("?");
  await expect.element(field).toHaveValue("Tea!?l");
});

it.each([
  { id: "longer", draft: "A draft that is longer than the first one", isAtOnce: true },
  { id: "later", draft: "A draft that is longer than the first one", isAtOnce: false },
  { id: "same", draft: "Hello world", isAtOnce: true },
])(
  "leaves the selection behind when another thread opens: $id",
  async ({ id, draft, isAtOnce }) => {
    const other = threadWithHistory(`thread-other-${id}`, 1);
    useComposerDraftStore.getState().setPrompt(scopeThreadRef(ENVIRONMENT_ID, other.id), draft);
    await using design = await open(`thread-left-${id}`, { others: [other] });
    await expect.element(question).toBeVisible();
    await userEvent.click(editor());
    await userEvent.keyboard("Hello world{Shift>}{ArrowLeft}{ArrowLeft}{ArrowLeft}{/Shift}");
    const isTyped = isAtOnce ? typeOnceMoved("!") : null;
    design.goTo(other.id);
    await expect.poll(isInDesign).toBe(false);
    if (isTyped === null) await userEvent.keyboard("!");
    await isTyped;
    await expect.poll(written).toBe(`${draft}!`);
  },
);

it("asks nothing in a design that holds something", async () => {
  await using _ = await open("thread-drawn", { elements: [emptyPage, frame] });
  await expect.poll(() => document.querySelector("[data-design-element]")).not.toBeNull();
  await expect.element(question).not.toBeInTheDocument();
  expect(isInDesign()).toBe(false);
});

it("shows a bot's question where the conversation is covered", async () => {
  await using _ = await open("thread-question", { given: asking });
  await expect.element(page.getByText("Which colour do you want?")).toBeVisible();
  expect(isInDesign()).toBe(true);
  // A question takes no press as it opens: moved on, the clock says that this is over.
  const now = performance.now.bind(performance);
  using _clock = vi.spyOn(performance, "now").mockImplementation(() => now() + 550);
  await page.getByText("Like the sea").click();
  await expect.poll(() => JSON.stringify(dispatchedCommands())).toContain("Blue");
});

it("does not say that nothing was drawn before the request has run", async () => {
  const threadId = ThreadId.make("thread-new");
  const show = (
    work: DesignConversation["work"],
    draftTarget: DesignConversation["draftTarget"],
  ) => (
    <DesignConversationContext
      value={{
        draftTarget,
        botId: null,
        composerSlot: null,
        canAsk: true,
        isKnown: true,
        work,
        isComposerInUse: () => false,
        hasUnsent: false,
        isSending: false,
        banners: null,
        onStart: () => {},
      }}
    >
      <DesignWelcome
        environmentId={ENVIRONMENT_ID}
        elements={new Map([[emptyPage.id, emptyPage]])}
        isLoaded
        canEdit
        isPageEmpty
        isDrawing={false}
        canvas={{ current: null }}
      />
    </DesignConversationContext>
  );
  const draft = DraftId.make("draft");
  const thread = scopeThreadRef(ENVIRONMENT_ID, threadId);
  const underWay = page.getByText(/^Work is under way/);
  const nothing = page.getByText(/^Nothing is drawn yet/);

  await using screen = await render(show("none", draft));
  await expect.element(starter(/^A website/)).toBeVisible();
  await screen.rerender(show("under-way", draft));
  await expect.element(underWay).toBeVisible();
  // The thread is there, its first run is not.
  await screen.rerender(show("none", thread));
  await expect.element(underWay).toBeVisible();
  await expect.element(nothing).not.toBeInTheDocument();
  await screen.rerender(show("ended", thread));
  await expect.element(nothing).toBeVisible();
  await expect.element(starter(/^A website/)).toBeVisible();
});
