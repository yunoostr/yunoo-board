import { RegistryContext } from "@effect/atom-react";
import type { LinearReferenceAnswer } from "@yunoo/client-runtime/state/linear-workspace";
import { EnvironmentId, type LinearReference, type ThreadPullRequestKey } from "@yunoo/contracts";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

const world = vi.hoisted(() => ({
  speaks: false,
  asked: [] as string[],
  opened: [] as string[],
  navigated: [] as object[],
}));

vi.mock("gt-react-native", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react-native")>();
  const sourceGT = await gt.getGT();
  return { ...gt, useGT: () => sourceGT, useMessages: () => gt.mFallback };
});
vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
}));
vi.mock("./LinkBadgeSheet", () => ({ LinkBadgeSheet: () => null }));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({
    navigate: (screen: string, params: object) => world.navigated.push({ screen, ...params }),
  }),
}));
vi.mock("../../native/useOpenPullRequest", () => ({
  useOpenPullRequest: () => (href: string) => world.opened.push(href),
}));
vi.mock("../browser/browserTabs", () => ({
  loopbackUrlForDevice: (href: string) => (href.includes("localhost") ? href : null),
}));
vi.mock("../../lib/appState", () => ({ useScreenReaderEnabled: () => world.speaks }));
vi.mock("../../i18n/messages", async () => ({ m: (await import("gt-react-native")).mFallback }));
vi.mock("../../lib/contextChipIcons.generated", () => ({
  CONTEXT_CHIP_ICON_SOURCES: new Proxy({}, { get: (_, name) => ({ uri: String(name) }) }),
  PROVIDER_CHIP_ICONS: {},
}));
vi.mock("../../lib/markdownFileIcons", () => ({
  markdownFileIconSource: () => ({ uri: "file" }),
  markdownIconAssetUri: ({ uri }: { readonly uri: string }) => uri,
}));
vi.mock("../../lib/markdownLinkIcons", () => ({ markdownLinkIcon: () => null }));
vi.mock("../../lib/nativeComposerTheme", () => ({
  createNativeComposerTheme: () => ({ text: "#101010" }),
}));
vi.mock("../../lib/useUniwindTheme", () => ({ useUniwindTheme: () => ({}) }));
vi.mock("../../lib/composerChipPresentation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/composerChipPresentation")>()),
  contextChipAccent: (accent: string) => accent,
}));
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
  useEnvironmentPreviewTunnelOff: () => false,
}));
vi.mock("../../state/issues", async () => {
  const { Atom } = await import("effect/reactivity");
  return { linkedIssueTitlesAtom: Atom.make(new Map()) };
});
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

import { withLinkTokens } from "./composerLinks";
import { useComposerLinks } from "./useComposerLinks";

const linear = Atom.make<AsyncResult.AsyncResult<LinearReferenceAnswer, string>>(
  AsyncResult.initial(true),
).pipe(Atom.keepAlive);

const TICKET = "https://linear.app/acme/issue/ENG-12/fix-the-login-page";
let root: Root;
let registry: AtomRegistry.AtomRegistry;
let links: ReturnType<typeof useComposerLinks>;

function Probe(props: { readonly value: string; readonly environmentId: EnvironmentId | null }) {
  links = useComposerLinks({ ...props, projectId: null, fontSize: 16 });
  return null;
}
const show = (value: string, environmentId: EnvironmentId | null = EnvironmentId.make("env")) =>
  act(async () =>
    root.render(
      <RegistryContext value={registry}>
        <Probe value={value} environmentId={environmentId} />
      </RegistryContext>,
    ),
  );
const token = (index = 0) => links.tokens[index]!;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Object.assign(world, { speaks: false, asked: [], opened: [], navigated: [] });
  registry = AtomRegistry.make();
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  registry.dispose();
});

it("draws an address by its name, then its number, and keeps the address", async () => {
  const value = `see ${TICKET} now`;
  await show(value);
  expect(links.tokens).toHaveLength(1);
  expect(token()).toMatchObject({
    type: "context",
    source: TICKET,
    start: 4,
    end: 4 + TICKET.length,
    detail: "ENG-12",
    tintsIcon: true,
  });
  expect(token().label.toLowerCase()).toContain("fix the login");
  expect(value.slice(token().start, token().end)).toBe(TICKET);
  expect(world.asked).toEqual(["ENG-12"]);
  // The native editors read no other form of color.
  for (const color of Object.values(token().badge)) expect(color).toMatch(/^#[\da-f]{6,8}$/i);
});

it("is no wider than the field, and says everything to a screen reader", async () => {
  await show(TICKET);
  const { label } = token();
  await act(async () => links.onWidth(150));
  await show(`${TICKET} `);
  expect(token().label.length).toBeLessThanOrEqual(label.length);

  world.speaks = true;
  await show(`${TICKET}  `);
  expect(token().detail).toBe("");
  expect(token().label).toContain("ENG-12");
});

it("opens the sheet of the badge pressed, and follows its address", async () => {
  await show(`${TICKET} http://localhost:3000/a`);
  expect(links.press({ start: 1, end: 3 })).toBe(false);
  expect(links.feed.openLink()).toBeNull();

  expect(links.press(token(0))).toBe(true);
  expect(links.feed.openLink()).toMatchObject({ href: TICKET });
  links.feed.openLink()!.follow();
  expect(world.opened).toEqual([TICKET]);

  expect(links.press(token(1))).toBe(true);
  links.feed.openLink()!.follow();
  expect(world.navigated).toEqual([
    { screen: "ThreadLocalPreview", environmentId: "env", url: "http://localhost:3000/a" },
  ]);
});

it("leaves a draft of no environment as text", async () => {
  await show(TICKET, null);
  expect(links.tokens).toEqual([]);
  const edit = { value: `${TICKET}a`, selection: { start: 3, end: 3 } };
  expect(links.edit(edit, { value: TICKET })).toBe(edit);
});

it("adds a space against a badge on iOS, as these tests are compiled", async () => {
  await show(TICKET);
  const end = TICKET.length;
  const edit = { value: `${TICKET}a`, selection: { start: end + 1, end: end + 1 } };
  const { value } = links.edit(edit, { value: TICKET, selection: { start: end, end } });
  expect(value).toBe(`${TICKET} a`);
});

it("lets what is already a chip stay one", async () => {
  await show(`[a](${TICKET}) ${TICKET}`);
  const chip = { start: 0, end: 5 + TICKET.length };
  expect(withLinkTokens([chip], links.tokens)).toEqual([chip, token()]);
  expect(withLinkTokens([{ start: 0, end: 500 }], links.tokens)).toEqual([{ start: 0, end: 500 }]);
});
