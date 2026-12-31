import { createMemoryHistory } from "@tanstack/react-router";
import {
  type LinearIssueSearchInput,
  SourceControlProviderKind,
  ThreadId,
  WS_METHODS,
} from "@yunoo/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@yunoo/contracts/settings";
import { formatThreadLink } from "@yunoo/shared/threadLinks";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { expect, it, vi } from "vite-plus/test";
import { cdp, page, userEvent } from "vite-plus/test/browser";

import { AppRoot } from "~/AppRoot";
// The route loads ChatView lazily; importing it here keeps its first transform out of the timeout.
import "~/components/ChatView";
import "~/index.css";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  answerRpc,
  dispatchedCommands,
  ENVIRONMENT_ID,
  type FakeDriver,
  PROJECT_ID,
  installFakeEnvironment,
  threadWithHistory,
} from "../../test/fakeEnvironment";
import { render } from "../../test/render";

// The socket is the only fake layer.
vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});
vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));

const KILN = {
  identifier: "ATL-12",
  title: "Fire the January kiln",
  url: "https://linear.app/pottery/issue/ATL-12/fire-the-january-kiln",
  status: { name: "In Progress", type: "started", color: "#f2c94c" },
};
const GLAZE = {
  identifier: "ATL-7",
  title: "Mix the blue glaze",
  url: "https://linear.app/pottery/issue/ATL-7/mix-the-blue-glaze",
  status: null,
};
const SHELF = {
  identifier: "ATL-45",
  title: "Build the shelf",
  url: "https://linear.app/pottery/issue/ATL-45/build-the-shelf",
  status: null,
};
const REPOSITORY = {
  canonicalKey: "github.com/acme/site",
  locator: {
    source: "git-remote" as const,
    remoteName: "origin",
    remoteUrl: "https://github.com/acme/site.git",
  },
  provider: SourceControlProviderKind.make("github"),
  owner: "acme",
  name: "site",
};
const PULL = {
  provider: "github",
  host: "github.com",
  projectId: PROJECT_ID,
  projectTitle: "render",
  repository: "acme/site",
  number: 45,
  title: "Opening hours of the kiln",
  url: "https://github.com/acme/site/pull/45",
  author: null,
  headBranch: "kiln-hours",
  baseBranch: "main",
  state: "merged",
  isDraft: false,
  mergeability: "unknown",
  additions: 0,
  deletions: 0,
  createdAt: "2026-03-01T00:00:00.000Z",
  updatedAt: "2026-03-01T00:00:00.000Z",
  viewerReviewRequested: false,
  labels: [],
};
const insertText = (text: string) => cdp().send("Input.insertText", { text });

/**
 * A thread open on a server that holds these issues; no Linear account when null. With
 * `firstRead`, their copy is being read from Linear until it settles.
 */
async function open(
  name: string,
  issues: ReadonlyArray<typeof KILN | typeof GLAZE> | null,
  hasRepository = false,
  firstRead?: Promise<ReadonlyArray<typeof KILN>>,
) {
  await page.viewport(1280, 800);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const thread = threadWithHistory(name, 1);
  const cleanup = new AsyncDisposableStack();
  cleanup.use(
    installFakeEnvironment([thread], {
      acceptCommands: true,
      ...(hasRepository ? { repositoryIdentity: REPOSITORY } : {}),
    }),
  );
  cleanup.use(
    answerRpc(WS_METHODS.pullRequestsList, () =>
      Effect.succeed({
        viewers: {},
        providers: [],
        entries: [PULL],
        errors: [],
        truncated: false,
        nextCursors: {},
      }),
    ),
  );
  const asked: string[] = [];
  cleanup.use(
    answerRpc(
      WS_METHODS.linearSearchIssues,
      ({ query, waitForCopies = false }: LinearIssueSearchInput) =>
        Effect.promise(async () => {
          if (!waitForCopies) asked.push(query);
          if (firstRead !== undefined && !waitForCopies) {
            return { hasCopy: false, isReading: true, issues: [] };
          }
          const held = firstRead === undefined ? issues : await firstRead;
          return {
            hasCopy: held !== null && held.length > 0,
            isReading: false,
            issues: (held ?? []).filter((issue) =>
              `${issue.identifier} ${issue.title}`.toLowerCase().includes(query.toLowerCase()),
            ),
          };
        }),
    ),
  );
  cleanup.use(
    answerRpc(WS_METHODS.linearLookup, () =>
      Effect.succeed({
        connected: issues !== null,
        entries: [
          issues === null
            ? null
            : { title: KILN.title, status: KILN.status, person: null, project: null },
        ],
      }),
    ),
  );
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${thread.id}`] }),
  );
  await router.load();
  // AppRoot brings its own router.
  cleanup.use(await render(<AppRoot router={router} />, { router: false }));
  await expect.element(page.getByText(`Answer 0 for ${name}.`)).toBeVisible();
  const box = page.getByRole("textbox", { name: `Message ${thread.title}`, exact: true });
  await userEvent.click(box);
  return { asked, box, [Symbol.asyncDispose]: () => cleanup.disposeAsync() };
}
const sentTexts = () =>
  dispatchedCommands().flatMap((command) =>
    command.type === "message.dispatch" ? [command.text] : [],
  );

it("finds a Linear issue with #, shows its badge, and sends the bot its whole address", async () => {
  await using app = await open("badges-hash", [KILN, GLAZE]);
  await insertText("Look at #");
  const options = page.getByRole("option");
  await expect
    .element(page.getByRole("option", { name: /ATL-12.*January kiln.*In Progress/ }))
    .toBeVisible();
  expect(options.elements()).toHaveLength(2);
  await expect.element(page.getByText("Linear issues")).toBeVisible();
  await userEvent.keyboard("kil");
  await expect.element(options).toHaveLength(1);
  // One question for the word, not one for each letter.
  await vi.waitFor(() => expect(app.asked).toEqual(["", "kil"]));
  await userEvent.keyboard("{Enter}");
  const badge = app.box.getByRole("link", { name: /Fire the January kiln/ });
  await expect.element(badge).toHaveAttribute("href", KILN.url);
  await insertText("and tell me");
  await userEvent.keyboard("{Enter}");
  const sent = `Look at ${KILN.url} and tell me`;
  await vi.waitFor(() => expect(sentTexts()).toEqual([sent]));
  // The message shows the badge the composer showed, and the composer is empty.
  await expect.element(badge).not.toBeInTheDocument();
  await expect
    .element(page.getByRole("link", { name: "Fire the January kiln, ATL-12" }))
    .toHaveAttribute("href", KILN.url);

  // Called back from the history, it is the same text, badge included.
  await userEvent.keyboard("{ArrowUp}");
  await expect.element(badge).toBeVisible();
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(sentTexts()).toEqual([sent, sent]));
});

it("sends a pasted text to the character, its addresses shown as badges", async () => {
  await using app = await open("badges-paste", null);
  const text = `Compare ${KILN.url} with (https://github.com/acme/site/pull/48), \`${GLAZE.url}\``;
  const clipboardData = new DataTransfer();
  clipboardData.setData("text/plain", text);
  app.box
    .element()
    .dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  await expect.element(app.box.getByRole("link")).toHaveLength(2);
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(sentTexts()).toEqual([text]));
});

it.each([
  { name: "code", before: "Code `", after: "` fin" },
  { name: "space", before: "", after: " fin" },
  { name: "comma", before: "See ", after: ", then go" },
  { name: "brackets", before: "[", after: "] ok" },
  { name: "angle brackets", before: "<", after: "> ok" },
  { name: "both backticks first", before: "`", after: "` fin", isAround: true },
])("sends exactly what was written around a pasted address: $name", async (row) => {
  await using app = await open(`badges-around-${row.name.replaceAll(" ", "-")}`, [KILN]);
  const { before, after, isAround = false } = row;
  const first = (isAround ? before + after : before).replaceAll("[", "[[");
  if (first) await userEvent.keyboard(first);
  if (isAround) await userEvent.keyboard(`{ArrowLeft>${after.length}/}`);
  const clipboardData = new DataTransfer();
  clipboardData.setData("text/plain", KILN.url);
  app.box
    .element()
    .dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  await userEvent.keyboard(`${isAround ? "" : after}{Enter}`);
  await vi.waitFor(() => expect(sentTexts()).toEqual([before + KILN.url + after]));
});

it("shows a pasted thread link as a badge with the thread's title", async () => {
  await using app = await open("badges-thread", null);
  const clipboardData = new DataTransfer();
  const ref = { environmentId: ENVIRONMENT_ID, threadId: ThreadId.make("badges-thread") };
  clipboardData.setData("text/plain", formatThreadLink(ref));
  app.box
    .element()
    .dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  const badge = app.box.getByRole("link", { name: /^Thread, / });
  await expect.element(badge).toHaveClass("link-badge");
  await insertText(" is done");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({
        type: "message.dispatch",
        text: expect.stringMatching(/ is done$/),
        context: expect.objectContaining({
          records: [expect.objectContaining({ kind: "thread", threadId: "badges-thread" })],
        }),
      }),
    ),
  );
  await expect.element(badge).not.toBeInTheDocument();
  await expect
    .element(page.getByRole("link", { name: /^Thread, / }).last())
    .toHaveClass("link-badge");
});

it("lists the pull requests under the Linear issues, and sends the one chosen as before", async () => {
  await using app = await open("badges-both", [KILN], true);
  await insertText("#kiln");
  await expect.element(page.getByRole("option", { name: /#45.*Opening hours/ })).toBeVisible();
  expect(
    page
      .getByRole("option")
      .elements()
      .map((option) => option.textContent),
  ).toEqual(["ATL-12Fire the January kilnIn Progress", "#45Opening hours of the kilnMerged"]);
  await expect.element(page.getByText("Pull requests", { exact: true })).toBeVisible();
  await userEvent.keyboard("{ArrowDown}{Enter}");
  await expect
    .element(app.box.getByRole("button", { name: /Opening hours of the kiln/ }))
    .toHaveClass("link-badge");
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() =>
    expect(dispatchedCommands()).toContainEqual(
      expect.objectContaining({
        type: "message.dispatch",
        context: expect.objectContaining({
          records: [expect.objectContaining({ kind: "review-comment" })],
        }),
      }),
    ),
  );
});

it("lists the pull requests first for a bare number, and Linear first for its own", async () => {
  await using _app = await open("badges-number", [SHELF], true);
  const options = () =>
    page
      .getByRole("option")
      .elements()
      .map((option) => option.textContent);
  await insertText("#45");
  await vi.waitFor(() =>
    expect(options()).toEqual(["#45Opening hours of the kilnMerged", "ATL-45Build the shelf"]),
  );
  await userEvent.keyboard("{Backspace}{Backspace}atl-45");
  await vi.waitFor(() => expect(options()).toEqual(["ATL-45Build the shelf"]));
});

it("adds the Linear issues once first read, without moving the highlight", async () => {
  const firstRead = Promise.withResolvers<ReadonlyArray<typeof KILN>>();
  await using app = await open("badges-first-read", [], true, firstRead.promise);
  // A query no other test asks: the client keeps the answers.
  await insertText("#ki");
  const pullRequest = page.getByRole("option", { name: /#45.*Opening hours/ });
  await expect.element(pullRequest).toHaveAttribute("aria-selected", "true");
  await expect.element(page.getByText("Loading Linear issues")).toBeVisible();
  firstRead.resolve([KILN]);
  const issue = page.getByRole("option", { name: /ATL-12/ });
  await expect.element(issue).toBeVisible();
  await expect.element(page.getByText("Loading Linear issues")).not.toBeInTheDocument();
  expect(issue.element().compareDocumentPosition(pullRequest.element())).toBe(
    Node.DOCUMENT_POSITION_FOLLOWING,
  );
  await expect.element(pullRequest).toHaveAttribute("aria-selected", "true");
  await userEvent.keyboard("{Enter}");
  await expect
    .element(app.box.getByRole("button", { name: /Opening hours of the kiln/ }))
    .toBeVisible();
});

it("leaves # as without Linear when the first read is refused", async () => {
  await using _app = await open("badges-refused", [], true, Promise.resolve([]));
  await insertText("#opening");
  await expect.element(page.getByRole("option", { name: /#45.*Opening hours/ })).toBeVisible();
  await expect.element(page.getByText("Loading Linear issues")).not.toBeInTheDocument();
  await expect.element(page.getByText("Pull requests", { exact: true })).not.toBeInTheDocument();
});

it("keeps what # listed before when no Linear account is connected", async () => {
  await using app = await open("badges-no-linear", null, true);
  await insertText("#hours");
  await vi.waitFor(() => expect(app.asked).toEqual(["hours"]));
  await expect.element(page.getByRole("option", { name: /#45.*Opening hours/ })).toBeVisible();
  await expect.element(page.getByText("Linear issues")).not.toBeInTheDocument();
  await expect.element(page.getByText("Pull requests", { exact: true })).not.toBeInTheDocument();
  await insertText("zz");
  await expect.element(page.getByText("No pull request matches hourszz.").first()).toBeVisible();
});
