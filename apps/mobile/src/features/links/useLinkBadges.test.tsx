import { DEFAULT_MOBILE_THEME_ID, getMobileThemeVariables } from "@yunoo/shared/mobileTheme";
import type { LinearReferenceAnswer } from "@yunoo/client-runtime/state/linear-workspace";
import {
  EnvironmentId,
  type LinearReference,
  ThreadId,
  type ThreadPullRequestKey,
} from "@yunoo/contracts";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { RegistryContext } from "@effect/atom-react";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const world = vi.hoisted(() => ({
  asked: [] as string[],
  copied: [] as string[],
  followed: [] as string[],
  speaks: false,
  mayRewrite: true,
  sheetGone: () => {},
}));
const Box = vi.hoisted(() => (props: { readonly children?: ReactNode }) => (
  <div>{props.children}</div>
));

vi.mock("gt-react-native", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react-native")>();
  const sourceGT = await gt.getGT();
  return { ...gt, useGT: () => sourceGT, useMessages: () => gt.mFallback };
});
vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  useWindowDimensions: () => ({ fontScale: 1 }),
  Image: () => null,
  ScrollView: Box,
  View: Box,
  Pressable: (props: { readonly children?: ReactNode; readonly onPress?: () => void }) => (
    <button onClick={props.onPress}>{props.children}</button>
  ),
}));
vi.mock("../../components/ThreadDot", () => ({
  ThreadDot: (props: { readonly state: { readonly dot: string }; readonly color?: string }) => (
    <i data-dot={props.state.dot} style={{ color: props.color }} />
  ),
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/Sheet", () => ({
  Sheet: (props: { readonly children?: ReactNode; readonly onClose: () => void }) => {
    world.sheetGone = props.onClose;
    return <div role="dialog">{props.children}</div>;
  },
}));
vi.mock("../../new-design/NdText", () => ({ NdText: Box }));
vi.mock("../../new-design/chat/ChatSheet", async () => {
  const { ChatSheetContext } = await import("../../new-design/chat/chatContext");
  return {
    ChatSheet: (props: { readonly children?: ReactNode; readonly onClosed: () => void }) => (
      <ChatSheetContext
        value={(then) => {
          props.onClosed();
          then?.();
        }}
      >
        <div role="dialog">{props.children}</div>
      </ChatSheetContext>
    ),
  };
});
vi.mock("../../lib/copyTextWithHaptic", () => ({
  copyTextWithHaptic: (text: string) => world.copied.push(text),
}));
vi.mock("../../lib/appState", () => ({ useScreenReaderEnabled: () => world.speaks }));
vi.mock("../../i18n/messages", async () => ({ m: (await import("gt-react-native")).mFallback }));
vi.mock("../issues/issuePresentation", () => ({ issueStatus: () => null }));
vi.mock("../../lib/contextChipIcons.generated", () => ({
  CONTEXT_CHIP_ICON_SOURCES: new Proxy({}, { get: (_, name) => ({ uri: String(name) }) }),
  PROVIDER_CHIP_ICONS: {},
}));
vi.mock("../../lib/markdownFileIcons", () => ({ markdownFileIconSource: () => ({ uri: "file" }) }));
vi.mock("../../lib/markdownLinkIcons", () => ({ markdownLinkIcon: () => null }));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ fontId: "dm-sans", themeAppearance: "light" }),
}));
vi.mock("../threads/ThreadMarkdownImage", async () => {
  const { createContext } = await import("react");
  return { MarkdownImageAvailableWidthContext: createContext(340) };
});
vi.mock("../../state/entities", () => ({
  readThreadLinkTitle: () => null,
  useProjects: () => [],
  useQuietThreadShell: () => null,
}));
vi.mock("../../state/issues", async () => {
  const { Atom } = await import("effect/reactivity");
  return { issueEnvironment: {}, linkedIssueTitlesAtom: Atom.make(new Map()) };
});
vi.mock("../../state/pull-requests", () => ({ composerPullRequests: {} }));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: () => ({ data: null, isPending: false }),
}));
vi.mock("../../state/use-thread-pr", async () => {
  const { Atom } = await import("effect/reactivity");
  const none = Atom.make(null);
  return { knownPullRequest: (_: ThreadPullRequestKey) => none };
});
vi.mock("../../state/linear", () => ({
  linearWorkspaceEnvironment: {
    reference: ({ input }: { readonly input: LinearReference }) => {
      world.asked.push(input.key);
      return linear;
    },
  },
}));

import { ChatDesignContext } from "../../new-design/chat/chatContext";
import { getNewDesignColors } from "../../new-design/colors";
import { badgeLabelWidth } from "./badgeText";
import { ConversationLinks, MessageLinks } from "./linkBadgeContext";
import { useLinkBadges } from "./useLinkBadges";

type Answer = AsyncResult.AsyncResult<LinearReferenceAnswer, string>;
const linear = Atom.make<Answer>(AsyncResult.initial(true)).pipe(Atom.keepAlive);
const COLORS = getNewDesignColors(
  DEFAULT_MOBILE_THEME_ID,
  "light",
  getMobileThemeVariables(DEFAULT_MOBILE_THEME_ID, "light"),
);
const TICKET = "https://linear.app/acme/issue/ENG-12/fix-the-login-page";

const FONT_SIZES = { text: 17, code: 15, headings: [24, 21, 19, 17, 17, 17] };

/** Shows what the native view is given, which only draws. */
function Text(props: { readonly markdown: string }) {
  const badges = useLinkBadges({
    markdown: props.markdown,
    fontSizes: FONT_SIZES,
    mayRewrite: world.mayRewrite,
    embeds: new Set(),
  });
  if (badges === null) return <p>plain</p>;
  return [...badges.drawings].map(([href, drawing]) => (
    <a
      key={href}
      data-kind={drawing.kind === "badge" && drawing.isOpen ? "open" : drawing.kind}
      onClick={() => {
        const follow = () => world.followed.push(href);
        if (!badges.press(href, follow)) follow();
      }}
    >
      {drawing.kind === "badge" ? drawing.label : ""}
      {drawing.kind === "badge" && drawing.number !== null ? <b> {drawing.number}</b> : null}
    </a>
  ));
}

let root: Root;
let host: HTMLElement;
let registry: AtomRegistry.AtomRegistry;

const show = (markdown: string, isWriting = false, design: typeof COLORS | null = COLORS) =>
  act(async () =>
    root.render(
      <RegistryContext value={registry}>
        <ChatDesignContext value={design}>
          <ConversationLinks
            environmentId={EnvironmentId.make("env")}
            threadId={ThreadId.make("here")}
          >
            <MessageLinks row="message" isWriting={isWriting}>
              <Text markdown={markdown} />
            </MessageLinks>
          </ConversationLinks>
        </ChatDesignContext>
      </RegistryContext>,
    ),
  );
const drawn = () =>
  [...host.querySelectorAll("a")].map((link) => [link.dataset.kind, link.textContent]);
const press = (element: Element | null | undefined) =>
  act(async () => element?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
const button = (label: string) =>
  [...host.querySelectorAll("button")].find((element) => element.textContent === label);
const sheet = () => host.querySelector('[role="dialog"]')?.textContent ?? null;
const answer = (title: string, status = "started") =>
  act(async () =>
    registry.set(
      linear,
      AsyncResult.success({
        connected: true,
        summary: {
          title,
          status: { name: "In review", type: status, color: "#00aa00" },
          person: "Nour",
          project: "Site",
        },
      } as LinearReferenceAnswer),
    ),
  );

beforeEach(() => {
  Object.assign(world, { asked: [], copied: [], followed: [], speaks: false, mayRewrite: true });
  registry = AtomRegistry.make();
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  registry.dispose();
});

describe("the links of a message", () => {
  it("are badges with their name first, then their number", async () => {
    await show(
      `${TICKET} https://github.com/acme/site/pull/48 https://docs.example/start [notes](/home/me/notes.md)`,
    );
    expect(drawn()).toEqual([
      ["badge", "Fix the login page ENG-12"],
      ["badge", "acme/site #48"],
      ["badge", "docs.example/start"],
      ["text", ""],
    ]);
    // On its own, for the native badge to draw it in grey.
    expect([...host.querySelectorAll("b")].map((number) => number.textContent)).toEqual([
      " ENG-12",
      " #48",
    ]);
  });

  it("stay text when their author chose it, with the real address in the sheet", async () => {
    await show(`[the new page](${TICKET}) and [github.com](https://evil.example/x)`);
    expect(drawn()).toEqual([
      ["text", ""],
      ["text", ""],
    ]);
    await press(host.querySelectorAll("a")[1]);
    expect(sheet()).toContain("evil.example");
    expect(sheet()).toContain("https://evil.example/x");
  });

  it("stay plain while their address is being written, and do nothing when pressed", async () => {
    await show("See https://linear.app/acme/issue/ENG-1", true);
    expect(drawn()).toEqual([["text", ""]]);
    expect(world.asked).toEqual([]);
    await press(host.querySelector("a"));
    expect([sheet(), world.followed]).toEqual([null, []]);
    await show(`See ${TICKET} for more`, true);
    expect(drawn()).toEqual([["badge", "Fix the login page ENG-12"]]);
  });

  it("show what the address says when the server cannot name it", async () => {
    await show(TICKET);
    await act(async () => registry.set(linear, AsyncResult.fail("Unknown request tag")));
    expect(drawn()).toEqual([["badge", "Fix the login page ENG-12"]]);
    await press(host.querySelector("a"));
    expect(sheet()).toContain("Name read from the address.");
  });

  it("take a late name in the room they have, and say it whole in the sheet", async () => {
    await show(TICKET);
    await answer("Fix the login page on small screens");
    const [[kind, label] = []] = drawn();
    expect(kind).toBe("badge");
    expect(label).toMatch(/^Fix the login.*… +ENG-12$/u);
    await press(host.querySelector("a"));
    expect(sheet()).toContain("Linear issue · ENG-12");
    expect(sheet()).toContain("Fix the login page on small screens");
    expect(sheet()).toContain("In review · Nour · Site");
    const dot = host.querySelector<HTMLElement>("[data-dot]");
    expect([dot?.dataset.dot, dot?.style.color]).toEqual(["working", "rgb(0, 170, 0)"]);
    expect(sheet()).toContain(TICKET);
  });

  it("read their whole name and kind aloud", async () => {
    world.speaks = true;
    await show(TICKET);
    await answer("Fix the login page on small screens");
    expect(drawn()).toEqual([
      ["badge", "ENG-12, Fix the login page on small screens, Linear issue"],
    ]);
    expect(host.querySelector("b")).toBeNull();
  });
});

/** The width of a drawn badge's name and number, in ems. */
function labelWidth(label: string): number {
  const [, text = label, number = null] = /^(.*) (ENG-12)$/u.exec(label) ?? [];
  return badgeLabelWidth({ text, number });
}

describe("a badge in a heading", () => {
  const HOST = "docs.a-rather-long-name-for-a-team.of-a-rather-long-company.example";
  /** What a badge of the bundled font in bold takes of the 340 points of the line. */
  const widthOf = (label: string, size: number) => (labelWidth(label) * 1.06 + 1.25) * size + 14;

  it.each(
    [1, 2, 3, 4, 5, 6].flatMap((level) => [
      // Android, and an iPhone where the text can be selected.
      { level, mayRewrite: false, size: FONT_SIZES.headings[level - 1]! },
      { level, mayRewrite: true, size: FONT_SIZES.code },
    ]),
  )("shows its end at the size it is drawn: %o", async ({ level, size, mayRewrite }) => {
    world.mayRewrite = mayRewrite;
    const marks = "#".repeat(level);
    await show(`${marks} ${TICKET}-on-small-screens-and-large-ones\n\n${marks} https://${HOST}/a`);
    const [ticket = "", site = ""] = drawn().map(([, label]) => label ?? "");
    expect(ticket).toMatch(/^Fix the .*… ENG-12$/u);
    expect(site).toMatch(/^….*company\.example$/u);
    for (const label of [ticket, site]) {
      expect(widthOf(label, size)).toBeLessThanOrEqual(340);
      expect(widthOf(label, size)).toBeGreaterThan(280);
    }
  });

  it("fits where the same address is drawn the largest", async () => {
    world.mayRewrite = false;
    const long = `${TICKET}-on-small-screens-and-large-ones`;
    await show(`# ${long}`);
    const alone = drawn();
    await show(`${long}\n\n# ${long}`);
    expect(drawn()).toEqual(alone);
  });

  it("fits a text that iPhone cannot write smaller", async () => {
    const long = `${TICKET}-on-small-screens-and-large-ones`;
    await show(`!${long}`);
    const [[, label = ""] = []] = drawn();
    expect(label).toMatch(/ENG-12$/u);
    expect((labelWidth(label ?? "") + 1.25) * FONT_SIZES.text + 14).toBeLessThanOrEqual(340);
  });
});

describe("the sheet of a link", () => {
  it.each(["canceled", "duplicate"])("marks a Linear issue that is %s as stopped", async (type) => {
    await show(TICKET);
    await answer("Fix the login page", type);
    await press(host.querySelector("a"));
    expect(host.querySelector<HTMLElement>("[data-dot]")?.dataset.dot).toBe("stopped");
  });

  it("opens the page only from its button, once it is closed", async () => {
    await show(TICKET);
    await press(host.querySelector("a"));
    expect(drawn()[0]?.[0]).toBe("open");
    expect(world.followed).toEqual([]);
    await press(button("Open"));
    expect(world.followed).toEqual([TICKET]);
    expect([sheet(), drawn()[0]?.[0]]).toEqual([null, "badge"]);
  });

  it("opens the page once it is closed in the current design too", async () => {
    await show(TICKET, false, null);
    await press(host.querySelector("a"));
    await press(button("Open"));
    expect(world.followed).toEqual([]);
    await act(async () => world.sheetGone());
    expect(world.followed).toEqual([TICKET]);
    expect(sheet()).toBeNull();
  });

  it("copies the whole address", async () => {
    await show(TICKET);
    await press(host.querySelector("a"));
    await press(button("Copy address"));
    expect(world.copied).toEqual([TICKET]);
    expect(sheet()).toBeNull();
  });

  it("leaves a file to open at once", async () => {
    await show("/home/me/notes.md and [notes.md](/home/me/notes.md)");
    expect(drawn()).toEqual([["badge", "notes.md"]]);
    await press(host.querySelector("a"));
    expect([sheet(), world.followed]).toEqual([null, ["/home/me/notes.md"]]);
  });
});
