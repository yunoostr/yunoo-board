import {
  EnvironmentId,
  IssueTrackerKind,
  ProjectId,
  type PullRequestSummary,
} from "@yunoo/contracts";
import type { LinearReferenceAnswer } from "@yunoo/client-runtime/state/linear-workspace";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

const linear = vi.hoisted(() => ({
  answer: null as LinearReferenceAnswer | null,
  listeners: new Set<() => void>(),
}));
vi.mock(import("~/state/linearWorkspace"), async (original) => {
  const { useSyncExternalStore } = await import("react");
  const subscribe = (listener: () => void) => {
    linear.listeners.add(listener);
    return () => linear.listeners.delete(listener);
  };
  return {
    ...(await original()),
    useLinearReference: () => useSyncExternalStore(subscribe, () => linear.answer),
  };
});
const pullRequests = vi.hoisted(() => ({ summary: null as PullRequestSummary | null }));
const app = vi.hoisted(() => ({ projects: [] as Array<Record<string, unknown>> }));
vi.mock(import("~/state/entities"), async (original) => ({
  ...(await original()),
  useProjects: () => app.projects as never,
  readThreadShell: (() => ({ projectId: "folder" })) as never,
}));
vi.mock(import("~/state/server"), async (original) => {
  const actual = await original();
  const { Atom } = await import("effect/reactivity");
  // Pull requests are read only where the environment has a configuration.
  const config = Atom.make({
    environment: { platform: { os: "linux" }, capabilities: {} },
    availableEditors: [],
    settings: { providerInstances: {} },
    providers: [],
  });
  const configValueAtom = (() => config) as never;
  return { ...actual, serverEnvironment: { ...actual.serverEnvironment, configValueAtom } };
});
vi.mock(import("~/state/pullRequests"), async (original) => ({
  ...(await original()),
  useSharedPullRequestSummary: () => pullRequests.summary as never,
}));

import { collectFindRuns, collectThreadFindRanges } from "./threadFindHighlights";
import { chatMarkdownClipboardPayload } from "../../markdown-clipboard";
import { act, render } from "../../../test/render";
import ChatMarkdown from "../ChatMarkdown";
import { LinkBadges, newDrawnLinks } from "./LinkBadge";
import { MarkdownLinkBadge } from "./MarkdownLinkBadge";

const TICKET = "https://linear.app/acme/issue/ENG-12/fix-the-login-page";
const PULL = "https://github.com/acme/site/pull/48";
const ISSUE = "https://github.com/acme/site/issues/7";
const SITE = "https://docs.example.com/guide/start";

const named = (title: string): LinearReferenceAnswer => ({
  connected: true,
  summary: { title, status: null, person: null, project: null },
});
function setup(answer: LinearReferenceAnswer | null = null) {
  linear.answer = answer;
  pullRequests.summary = null;
  app.projects = [];
}
const answerWith = (answer: LinearReferenceAnswer) =>
  act(() => {
    linear.answer = answer;
    for (const listener of linear.listeners) listener();
  });

const message = (
  text: string,
  isStreaming = false,
  drawn = newDrawnLinks(),
  width = 640,
): ReactNode => (
  <div style={{ width, paddingTop: 220 }}>
    <LinkBadges row="message" drawn={drawn}>
      <ChatMarkdown
        cwd="/tmp/project"
        text={text}
        isStreaming={isStreaming}
        threadRef={{ environmentId: EnvironmentId.make("workspace"), threadId: "thread" as never }}
      />
    </LinkBadges>
  </div>
);
const badges = (root: ParentNode) => [...root.querySelectorAll<HTMLElement>(".link-badge")];
const labels = (root: ParentNode) => badges(root).map((badge) => badge.getAttribute("aria-label"));

describe("a message's link badges", () => {
  it("name each kind of target, with its number", async () => {
    setup(named("Fix the login page for good"));
    await using screen = await render(
      message(`${TICKET} and ${PULL} and ${ISSUE} and ${SITE} and [App.tsx](/tmp/project/App.tsx)`),
    );
    expect(labels(screen.container).slice(0, 4)).toEqual([
      "Fix the login page for good, ENG-12",
      "acme/site, #48",
      "acme/site, #7",
      "docs.example.com/guide/start",
    ]);
    expect(badges(screen.container)[4]!.textContent).toBe("App.tsx");
    expect(badges(screen.container)[0]!.textContent).toBe("Fix the login page for goodENG-12");
    // One element per link: the badge is the link.
    expect(badges(screen.container).every((badge) => badge.matches("a[href]"))).toBe(true);
  });

  it("say a pull request's title once Yunoo has it, and do not trust the message's", async () => {
    setup();
    pullRequests.summary = { title: "Opening hours", state: "merged" } as PullRequestSummary;
    await using screen = await render(
      message(`[PR #48](${PULL}), [Opening hours (#48)](${PULL}) and [Delete everything](${PULL})`),
    );
    expect(labels(screen.container)).toEqual(["Opening hours, #48", "Opening hours, #48"]);
    const chosen = screen.container.querySelector(".chat-markdown-chosen-link")!;
    expect(chosen.textContent).toBe("Delete everything");
    expect(getComputedStyle(chosen).textDecorationLine).toBe("underline");
    // In the text's own color: the underline alone tells it is a link.
    expect(getComputedStyle(chosen).color).toBe(getComputedStyle(chosen.parentElement!).color);
  });

  it("keep a lookalike address a website, under its real domain", async () => {
    setup(named("Never shown"));
    await using screen = await render(
      message(
        "https://linear.app.example.net/acme/issue/ENG-12 https://github.com.example.net/acme/site/pull/48 https://github.com@example.net/acme",
      ),
    );
    expect(labels(screen.container)).toEqual([
      "linear.app.example.net/acme/issue/ENG-12",
      "github.com.example.net/acme/site/pull/48",
      "example.net/acme",
    ]);
  });

  it("show a ticket's status with its icon on the card, in Linear's color", async () => {
    setup({
      connected: true,
      summary: {
        title: "Fix the login page",
        status: { name: "In review", type: "started", color: "#f2994a" },
        person: "Lina",
        project: null,
      },
    });
    await using screen = await render(message(TICKET));
    await userEvent.hover(badges(screen.container)[0]!);
    const status = page.getByText("In review · Lina");
    await expect.element(status).toBeVisible();
    const icon = status.element().closest("p")!.querySelector("svg")!;
    expect(getComputedStyle(icon).color).toBe("rgb(242, 153, 74)");
  });

  it("say on the card when a bound workspace's ticket is not in the copy", async () => {
    setup({ connected: true, summary: null });
    const environmentId = EnvironmentId.make("workspace");
    await using screen = await render(
      <div style={{ paddingTop: 220 }}>
        <MarkdownLinkBadge
          link={<a href={TICKET} />}
          href={TICKET}
          label={TICKET}
          environmentId={environmentId}
          pullRequest={null}
          isPullRequestHostKnown={false}
          issue={{
            projectId: ProjectId.make("site"),
            tracker: IssueTrackerKind.make("linear"),
            host: "linear.app",
            scope: "ENG",
            key: "ENG-12",
          }}
          place={0}
        >
          {TICKET}
        </MarkdownLinkBadge>
      </div>,
    );
    await userEvent.hover(badges(screen.container)[0]!);
    await expect
      .element(
        page.getByText("Name read from the address. This page is not in Yunoo's copy of Linear."),
      )
      .toBeVisible();
  });

  it("keep the real domain when the project has no known repository", async () => {
    setup();
    const environmentId = "workspace";
    app.projects = [{ id: "folder", environmentId, repositoryIdentity: null, title: "Folder" }];
    const forged = "https://github.example.net/acme/site/pull/48";
    const selfHosted = "https://forge.example.org/acme/site/pull/48";
    const text = `${forged} and ${selfHosted}`;
    {
      await using screen = await render(message(text));
      expect(labels(screen.container)).toEqual([
        "github.example.net/acme/site/pull/48",
        "forge.example.org/acme/site/pull/48",
      ]);
    }
    // A project whose repository is on that server vouches for it, and for it alone.
    const remoteUrl = "https://forge.example.org/acme/site.git";
    app.projects.push({
      id: "site",
      environmentId,
      title: "Site",
      repositoryIdentity: {
        canonicalKey: "forge.example.org/acme/site",
        provider: "github",
        displayName: "acme/site",
        locator: { source: "git-remote", remoteName: "origin", remoteUrl },
      },
    });
    await using screen = await render(message(text));
    expect(labels(screen.container)).toEqual([
      "github.example.net/acme/site/pull/48",
      "acme/site, #48",
    ]);
  });

  // `linkFindText`'s test of the same name reads the same text on the server's side.
  it("gives the server the text the screen is searched by", async () => {
    setup(named("Fix the login page for good"));
    pullRequests.summary = { title: "Opening hours", state: "merged" } as PullRequestSummary;
    const text =
      "The login page: https://linear.app/acme/issue/ENG-12/fix-the-login-page, https://github.com/acme/site/pull/48, [PR #48](https://github.com/acme/site/pull/48) and [Opening hours](https://github.com/acme/site/pull/48).\n\nThe guide is https://docs.example.com/guide/start, [the login guide](https://docs.example.com/guide/start) or [this file](/tmp/project/App.tsx) and [App.tsx](/tmp/project/App.tsx).";
    await using screen = await render(
      <div data-timeline-row-id="row">
        <div data-thread-find-text>{message(text)}</div>
      </div>,
    );
    expect(
      collectFindRuns(screen.container).flatMap((run) => (run.text.trim() ? [run.text] : [])),
    ).toEqual([
      "The login page: Fix the login page ENG-12, acme/site #48, PR #48 and Opening hours.",
      "The guide is docs.example.com/guide/start, the login guide or this file and App.tsx.",
    ]);
    const found = (query: string) =>
      collectThreadFindRanges(screen.container, query).map(({ range }) => range.toString());
    // A match in a badge marks it whole, under the name it shows here.
    expect(found("login page")).toEqual(["login page", "Fix the login page for goodENG-12"]);
    expect(found("ENG-12")).toEqual(["Fix the login page for goodENG-12"]);
    expect(found("acme/site #48")).toEqual(["Opening hours#48"]);
    expect(found("page ENG-12, acme")).toEqual([
      "Fix the login page for goodENG-12, Opening hours#48",
    ]);
    expect(found("guide")).toEqual(["guide", "docs.example.com/guide/start", "guide"]);
    // Only this screen knows it: the server does not count it either.
    expect(found("for good")).toEqual([]);
  });

  it("show where a chosen text really leads", async () => {
    setup();
    await using screen = await render(message(`Read [the bank's page](${SITE}) first.`));
    expect(badges(screen.container)).toEqual([]);
    await userEvent.hover(screen.getByRole("link", { name: "the bank's page" }));
    await expect.element(page.getByText("docs.example.com", { exact: true })).toBeVisible();
    await expect.element(page.getByText(SITE, { exact: true })).toBeVisible();
  });

  it("wait for the end of an address still being written", async () => {
    setup();
    await using screen = await render(message(`See ${SITE}`, true));
    expect(badges(screen.container)).toEqual([]);
    expect(screen.container.querySelector("a")).toBeNull();
    await expect.element(screen.getByText(SITE)).toBeVisible();
    await screen.rerender(message(`See ${SITE}/next then`, true));
    expect(labels(screen.container)).toEqual(["docs.example.com/guide/start/next"]);
    await screen.rerender(message(`See ${SITE}`));
    expect(labels(screen.container)).toEqual(["docs.example.com/guide/start"]);
  });

  it("leave code alone", async () => {
    setup();
    await using screen = await render(message(`\`${TICKET}\`\n\n\`\`\`sh\ncurl ${PULL}\n\`\`\``));
    expect(badges(screen.container)).toEqual([]);
  });

  it("copy as whole addresses, and select with their line", async () => {
    setup();
    await using screen = await render(message(`Look at ${TICKET} and ${PULL} today`));
    await answerWith(named("Fix the login page for good, on every screen"));
    const root = screen.container.querySelector<HTMLElement>(".chat-markdown")!;
    const paragraph = root.querySelector("p")!;
    await userEvent.tripleClick(paragraph, { position: { x: 10, y: 10 } });
    const selection = window.getSelection()!;
    expect(selection.toString()).toContain("today");
    expect(chatMarkdownClipboardPayload(selection)?.text).toBe(
      `Look at ${TICKET} and ${PULL} today`,
    );
    const html = document.createElement("div");
    html.innerHTML = chatMarkdownClipboardPayload(selection)!.html;
    expect(html.textContent).toContain("on every screen ENG-12 and acme/site #48 today");
    selection.removeAllRanges();
  });

  it("change neither their size nor the height of their line on hover", async () => {
    setup(named("Fix the login page for good"));
    await using screen = await render(message(`Before ${TICKET} after.\n\nPlain`));
    const [first, plain] = screen.container.querySelectorAll("p");
    expect(first!.getBoundingClientRect().height).toBe(plain!.getBoundingClientRect().height);
    const badge = badges(screen.container)[0]!;
    const box = () => JSON.stringify(badge.getBoundingClientRect());
    const before = box();
    await userEvent.hover(badge);
    const icon = badge.querySelector(".link-badge-icon")!;
    await vi.waitFor(() =>
      expect([...icon.children].map((part) => getComputedStyle(part).opacity)).toEqual(["0", "1"]),
    );
    expect(box()).toBe(before);
  });

  const SHORT = named("Fix it");
  const LONG = named("A name far longer than what the address of this ticket said at first");
  const BARE = "https://linear.app/acme/issue/ENG-12";

  /** The room between the frame and what it holds, on each side. */
  function slack(badge: HTMLElement) {
    const frame = badge.getBoundingClientRect();
    const words = document.createRange();
    words.selectNodeContents(badge.querySelector(".link-badge-name")!);
    const name = badge.querySelector(".link-badge-name")!.getBoundingClientRect();
    return {
      left: badge.querySelector(".link-badge-icon > *")!.getBoundingClientRect().left - frame.left,
      right: frame.right - badge.querySelector(".link-badge-number")!.getBoundingClientRect().right,
      afterName: name.right - Math.min(name.right, words.getBoundingClientRect().right),
    };
  }
  const expectSnug = (badge: HTMLElement) => {
    const { left, right, afterName } = slack(badge);
    // The margins of the design, 4 and 6 px, and the border.
    expect(left).toBeCloseTo(5, 0);
    expect(right).toBeCloseTo(7, 0);
    expect(afterName).toBeLessThan(0.5);
  };

  it.each([
    ["known at once", SHORT, null],
    ["not known", null, null],
    ["late and shorter", null, SHORT],
    ["late and longer", null, LONG],
  ])("fit their frame to a name %s", async (_when, atOnce, late) => {
    setup(atOnce);
    await using screen = await render(message(`${TICKET} and ${BARE} are done.`));
    if (late !== null) await answerWith(late);
    const title = (late ?? atOnce)?.summary?.title;
    if (title !== undefined) {
      expect(labels(screen.container)).toEqual([`${title}, ENG-12`, `${title}, ENG-12`]);
    }
    for (const badge of badges(screen.container)) expectSnug(badge);
  });

  it.each([
    ["shorter", "Fix it"],
    ["longer", "Fix the login page for good"],
  ])(
    "show a %s name whole after a reload, as wide as when it is known at once",
    async (_, title) => {
      const text = `Where is ${TICKET}?\n\n- ${TICKET}\n- Then ${BARE}`;
      const widths = () => badges(document).map((badge) => badge.getBoundingClientRect().width);
      let atOnce: number[];
      setup(named(title));
      {
        await using _screen = await render(message(text));
        atOnce = widths();
      }
      // A reload draws the message before the names are back.
      setup();
      await using _screen = await render(message(text));
      await answerWith(named(title));
      expect(widths()).toEqual(atOnce);
      for (const badge of badges(document)) {
        const name = badge.querySelector(".link-badge-name")!;
        expect(name.textContent).toBe(title);
        expect(name.scrollWidth).toBeLessThanOrEqual(name.clientWidth + 1);
        expectSnug(badge);
      }
    },
  );

  it("keep the message's height when a name comes late, whatever the width", async () => {
    let cut = 0;
    let apart = 0;
    for (const answer of [SHORT, LONG]) {
      for (let width = 300; width <= 660; width += 30) {
        setup();
        const drawn = newDrawnLinks();
        const text = `The work on ${TICKET} is done, and ${BARE} waits for the end of the week.`;
        const height = () =>
          document.querySelector(".chat-markdown")!.getBoundingClientRect().height;
        let before: number;
        let boxes: string;
        const drawnBoxes = () =>
          JSON.stringify(badges(document).map((badge) => badge.getBoundingClientRect()));
        {
          await using _screen = await render(message(text, false, drawn, width));
          before = height();
          await answerWith(answer);
          expect(height()).toBe(before);
          for (const badge of badges(document)) {
            expectSnug(badge);
            const name = badge.querySelector(".link-badge-name")!;
            if (badge.style.getPropertyValue("--link-badge-name") !== "") cut += 1;
            if (badge.style.getPropertyValue("--link-badge-gap") !== "") apart += 1;
            expect(name.textContent).toBe(answer.summary!.title);
          }
          boxes = drawnBoxes();
        }
        // Out of view and back: the list kept the message's height, so it is drawn the same.
        await using _back = await render(message(text, false, drawn, width));
        expect(height()).toBe(before);
        expect(drawnBoxes()).toBe(boxes);
      }
    }
    // Both ways to hold the height were met on the way.
    expect(cut).toBeGreaterThan(0);
    expect(apart).toBeGreaterThan(0);
  });

  it("give a shortened name its width back when the message is widened, also out of view", async () => {
    for (const isOutOfView of [false, true]) {
      setup();
      const drawn = newDrawnLinks();
      const text = `The work on ${TICKET} is done.`;
      const held = () =>
        badges(document).map((badge) => badge.style.getPropertyValue("--link-badge-name") !== "");
      const screen = await render(message(text, false, drawn, 330));
      await answerWith(LONG);
      expect(held()).toEqual([true]);
      if (isOutOfView) {
        await screen[Symbol.asyncDispose]();
        await using _back = await render(message(text, false, drawn, 700));
        await vi.waitFor(() => expect(held()).toEqual([false]));
        expectSnug(badges(document)[0]!);
        continue;
      }
      await using _screen = screen;
      await screen.rerender(message(text, false, drawn, 700));
      await vi.waitFor(() => expect(held()).toEqual([false]));
      expectSnug(badges(document)[0]!);
    }
  });

  it("take a name that came while the message was out of view, at the same height", async () => {
    setup();
    const drawn = newDrawnLinks();
    const text = `The work on ${TICKET} is done, and ${BARE} waits for the end of the week.`;
    const height = () => document.querySelector(".chat-markdown")!.getBoundingClientRect().height;
    let before: number;
    {
      await using _screen = await render(message(text, false, drawn, 360));
      before = height();
    }
    linear.answer = LONG;
    await using _back = await render(message(text, false, drawn, 360));
    expect(height()).toBe(before);
    for (const badge of badges(document)) {
      expect(badge.textContent).toContain(LONG.summary!.title);
      expectSnug(badge);
    }
  });

  it("stay badges when the message comes back with the name its text guessed", async () => {
    setup();
    const drawn = newDrawnLinks();
    const text = `Before ${TICKET} and [Fix the login page for good](${TICKET}) after`;
    {
      await using _screen = await render(message(text, false, drawn));
      await answerWith(named("Fix the login page for good"));
      expect(badges(document)).toHaveLength(1);
    }
    await using _back = await render(message(text, false, drawn));
    expect(labels(document)).toEqual(["Fix the login page for good, ENG-12"]);
  });

  it.each([
    [null, "Name read from the address."],
    [{ connected: false, summary: null }, "Name read from the address. Linear is not connected."],
    [
      { connected: true, summary: null },
      "Name read from the address. This page is not in Yunoo's copy of Linear.",
    ],
  ])("say when a ticket's name is only read from its address: %j", async (answer, note) => {
    setup(answer);
    await using screen = await render(message(TICKET));
    expect(labels(screen.container)).toEqual(["Fix the login page, ENG-12"]);
    await userEvent.hover(badges(screen.container)[0]!);
    await expect.element(page.getByText(note, { exact: true })).toBeVisible();
    await expect.element(page.getByText(TICKET, { exact: true })).toBeVisible();
  });
});
