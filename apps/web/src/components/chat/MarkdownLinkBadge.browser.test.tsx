import { EnvironmentId, type PullRequestSummary } from "@yunoo/contracts";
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
vi.mock(import("~/state/pullRequests"), async (original) => ({
  ...(await original()),
  useSharedPullRequestSummary: () => pullRequests.summary as never,
}));

import { chatMarkdownClipboardPayload } from "../../markdown-clipboard";
import { act, render } from "../../../test/render";
import ChatMarkdown from "../ChatMarkdown";
import { LinkBadges, type DrawnLinks } from "./LinkBadge";

const TICKET = "https://linear.app/acme/issue/ENG-12/fix-the-login-page";
const PROJECT = "https://linear.app/acme/project/spring-release-0123456789ab";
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
}
const answerWith = (answer: LinearReferenceAnswer) =>
  act(() => {
    linear.answer = answer;
    for (const listener of linear.listeners) listener();
  });

const message = (text: string, isStreaming = false, drawn: DrawnLinks = new Map()): ReactNode => (
  <div style={{ width: 640, paddingTop: 220 }}>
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
    selection.removeAllRanges();
  });

  it("move nothing when a name comes late, nor on hover, nor the height of their line", async () => {
    setup();
    await using screen = await render(message(`Before ${TICKET} after, then ${PROJECT}.\n\nPlain`));
    const [first, plain] = screen.container.querySelectorAll("p");
    const boxes = () =>
      badges(screen.container).map((badge) => {
        const { left, top, width, height } = badge.getBoundingClientRect();
        return { left, top, width, height };
      });
    expect(labels(screen.container)).toEqual(["Fix the login page, ENG-12", "Spring release"]);
    expect(first!.getBoundingClientRect().height).toBe(plain!.getBoundingClientRect().height);
    const before = boxes();
    await answerWith(named("A name far longer than what the address of this ticket said at first"));
    expect(labels(screen.container)[0]).toContain("A name far longer");
    expect(boxes()).toEqual(before);
    await userEvent.hover(badges(screen.container)[0]!);
    const icon = badges(screen.container)[0]!.querySelector(".link-badge-icon")!;
    await vi.waitFor(() =>
      expect([...icon.children].map((part) => getComputedStyle(part).opacity)).toEqual(["0", "1"]),
    );
    expect(boxes()).toEqual(before);
  });

  it("keep their room when the message comes back into view", async () => {
    setup();
    // An address without a name still leaves room for one.
    {
      await using screen = await render(message("https://linear.app/acme/issue/ENG-12"));
      const width = () => badges(screen.container)[0]!.getBoundingClientRect().width;
      const before = width();
      await answerWith(named("Fix the login"));
      expect(labels(screen.container)).toEqual(["Fix the login, ENG-12"]);
      expect(width()).toBe(before);
      const name = screen.container.querySelector(".link-badge-name")!;
      expect(name.scrollWidth).toBeLessThanOrEqual(name.clientWidth);
    }
    setup();
    const drawn: DrawnLinks = new Map();
    const text = `Before ${TICKET} and [Fix the login page for good](${TICKET}) after`;
    const width = () => badges(document)[0]!.getBoundingClientRect().width;
    let before: number;
    {
      await using _screen = await render(message(text, false, drawn));
      before = width();
      await answerWith(named("Fix the login page for good"));
      expect(badges(document)).toHaveLength(1);
    }
    await using _back = await render(message(text, false, drawn));
    expect(labels(document)).toEqual(["Fix the login page for good, ENG-12"]);
    expect(width()).toBe(before);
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
