import { RegistryContext } from "@effect/atom-react";
import { type SpaceView, spaceView } from "@yunoo/client-runtime/state/open-space";
import { shownSpaces } from "@yunoo/client-runtime/state/spaces";
import { BotId, EnvironmentId, ProjectId, SpaceId } from "@yunoo/contracts";
import { AtomRegistry } from "effect/reactivity";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const fixture = vi.hoisted(() => ({
  open: vi.fn(),
  view: undefined as SpaceView | undefined,
  machines: [
    { environmentId: "laptop", label: "Laptop", connectionState: "connected" },
    { environmentId: "studio", label: "Studio", connectionState: "connected" },
  ],
}));

vi.mock("react-native", () => {
  const Children = ({ children }: { children?: ReactNode }) => <>{children}</>;
  return {
    View: Children,
    ScrollView: Children,
    Pressable: (props: {
      accessibilityLabel?: string;
      children?: ReactNode;
      onPress?: () => void;
    }) => (
      <button aria-label={props.accessibilityLabel} onClick={props.onPress}>
        {props.children}
      </button>
    ),
  };
});
vi.mock("@react-navigation/native", () => ({
  StackActions: { replace: (name: string, params: object) => [name, params] },
  useNavigation: () => ({
    navigate: (name: string, params: object) => fixture.open([name, params]),
    dispatch: fixture.open,
  }),
  useRoute: () => ({ key: "sheet" }),
}));
vi.mock("react-native-safe-area-context", () => ({ useSafeAreaInsets: () => ({ bottom: 0 }) }));
vi.mock("gt-react-native", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react-native")>();
  const sourceGT = await gt.getGT();
  return { ...gt, useGT: () => sourceGT };
});
vi.mock("../../components/BotFace", () => ({ BotFace: () => null }));
vi.mock("../../components/ui/AppBar", () => ({ AppBar: () => null }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppText", () => ({ AppText: () => null }));
vi.mock("../../components/ui/Button", () => ({ Button: () => null }));
vi.mock("./SheetPickerRow", () => ({ SheetPickerRow: () => null }));
vi.mock("../../lib/uuid", () => ({ uuidv4: () => "request" }));
vi.mock("../../state/demo", () => ({ useHiddenInDemo: () => () => false }));
vi.mock("../../state/use-composer-drafts", () => ({}));
vi.mock("../layout/workspace/useSelectWorkspaceDetail", () => ({
  useSelectWorkspaceDetail: () => () => undefined,
}));
vi.mock("../../state/workspace", () => ({
  useWorkspaceState: () => ({ environments: fixture.machines }),
}));
vi.mock("../home/home-list-filter-menu", () => ({
  homeListFilterEnvironments: (environments: ReadonlyArray<object>) => environments,
}));
vi.mock("../../state/spaces", () => ({ useSpaceView: () => fixture.view }));
vi.mock("../../new-design/spaces/space-projects", () => ({ useSpaceProjects: () => null }));
vi.mock("../../state/entities", () => ({
  useProjects: () =>
    fixture.machines.map(({ environmentId }) => ({
      environmentId,
      id: `${environmentId}-site`,
      archivedAt: null,
    })),
}));
vi.mock("../../state/bot-directory", () => ({
  useBotDirectory: (selection: string | ReadonlyArray<string> | null) => ({
    blocks: fixture.machines
      .filter(
        ({ environmentId }) => selection === null || [selection].flat().includes(environmentId),
      )
      .map(({ environmentId, label }) => ({
        environmentId,
        label,
        ungrouped: ["glaze", "kiln"].map((name) => ({
          environmentId,
          bot: { id: `${environmentId}-${name}` },
        })),
        groups: [],
      })),
  }),
}));
vi.mock("../../state/preferences", async () => {
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const lastThreadProject = { environmentId: "laptop", projectId: "laptop-site" };
  return {
    mobilePreferencesAtom: Atom.make(AsyncResult.success({ lastThreadProject })),
    saveMobilePreferences: {},
  };
});
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => async () => undefined }));
vi.mock("./useNewChatAgent", () => ({ useNewChatAgent: () => ({ selectedModel: null }) }));

import { NewFrameContext } from "../../new-design/frame/new-frame-context";
import { useNewChatDirectory } from "../../new-design/spaces/new-chat-space";
import { directoryBots } from "../../state/bot-directory.logic";
import { HomeListOptionsProvider } from "../home/home-list-options";
import { NewChatSheet } from "./NewChatSheet";
import { useNewChatSelection } from "./useNewChatSelection";

const laptop = EnvironmentId.make("laptop");
const studio = EnvironmentId.make("studio");
const at = "2026-01-01T00:00:00.000Z";
const space = (id: string, isDefault: boolean) => ({
  id: SpaceId.make(id),
  name: id,
  color: "#c8643c",
  icon: null,
  isDefault,
  createdAt: at,
  updatedAt: at,
});

/** The laptop has one space; the studio two, and its kiln bot is in the second. */
const opened = (chosen: { environmentId: EnvironmentId; spaceId: string } | null) =>
  spaceView(
    new Map([
      [laptop, shownSpaces({ spaces: [space("home", true)], bots: [] }, "Laptop")],
      [
        studio,
        shownSpaces(
          {
            spaces: [space("pottery", true), space("shop", false)],
            bots: [{ botId: BotId.make("studio-kiln"), spaceId: SpaceId.make("shop") }],
          },
          "Studio",
        ),
      ],
    ]),
    chosen && { ...chosen, spaceId: SpaceId.make(chosen.spaceId) },
  );

/** Shows something on a phone where the laptop was chosen before the new navigation. */
function show(newFrame: boolean, page: ReactNode, use: (shown: HTMLElement) => void = () => {}) {
  const shown = document.createElement("div");
  const root = createRoot(shown);
  const registry = AtomRegistry.make();
  act(() =>
    root.render(
      <RegistryContext value={registry}>
        <NewFrameContext value={newFrame}>
          <HomeListOptionsProvider
            projectGroupingMode="repository"
            savedFilters={{ environmentId: laptop, projectKey: null }}
          >
            {page}
          </HomeListOptionsProvider>
        </NewFrameContext>
      </RegistryContext>,
    ),
  );
  use(shown);
  act(() => root.unmount());
  registry.dispose();
}

/** What "New chat" offers. */
function offered(newFrame: boolean) {
  const seen: { bots: ReadonlyArray<string>; project: ProjectId | undefined } = {
    bots: [],
    project: undefined,
  };
  function Probe() {
    seen.project = useNewChatSelection("sheet").project?.id;
    seen.bots = directoryBots(useNewChatDirectory()).map(({ bot }) => bot.id);
    return null;
  }
  show(newFrame, <Probe />);
  return seen;
}

/** What "New bot" is opened with. */
function newBotParams(newFrame: boolean) {
  fixture.open.mockClear();
  show(newFrame, <NewChatSheet />, (shown) =>
    shown.querySelector<HTMLElement>('[aria-label="New bot"]')?.click(),
  );
  return fixture.open.mock.lastCall?.[0];
}

beforeEach(() => vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true));
afterEach(() => vi.unstubAllGlobals());

describe("a new chat, with a machine still saved by the current navigation", () => {
  it("offers the bots of the open space and a project of its machine", () => {
    fixture.view = opened({ environmentId: studio, spaceId: "shop" });
    expect(offered(true)).toEqual({ bots: ["studio-kiln"], project: "studio-site" });
  });

  it("offers the bots of a space on several machines, and the last project of either", () => {
    const shared = (id: string, bot: string) =>
      shownSpaces(
        {
          spaces: [space(id, true), space("shop", false)],
          bots: [{ botId: BotId.make(bot), spaceId: SpaceId.make("shop") }],
        },
        id,
      );
    fixture.view = spaceView(
      new Map([
        [laptop, shared("home", "laptop-kiln")],
        [studio, shared("pottery", "studio-kiln")],
      ]),
      { environmentId: studio, spaceId: SpaceId.make("shop") },
    );
    expect(offered(true)).toEqual({
      bots: ["laptop-kiln", "studio-kiln"],
      project: "laptop-site",
    });
  });

  it("offers every machine under All", () => {
    fixture.view = opened(null);
    expect(offered(true).bots).toEqual([
      "laptop-glaze",
      "laptop-kiln",
      "studio-glaze",
      "studio-kiln",
    ]);
  });

  it("follows the saved machine in the current navigation", () => {
    fixture.view = opened({ environmentId: studio, spaceId: "shop" });
    expect(offered(false)).toEqual({
      bots: ["laptop-glaze", "laptop-kiln"],
      project: "laptop-site",
    });
  });

  it("makes a new bot on the saved machine in the current navigation", () => {
    fixture.view = opened({ environmentId: studio, spaceId: "shop" });
    expect(newBotParams(false)).toEqual(["NewBot", { environmentId: laptop }]);
  });

  it("makes a new bot on the machine of the open space, or on any under All", () => {
    fixture.view = opened({ environmentId: studio, spaceId: "shop" });
    expect(newBotParams(true)).toEqual(["NewBotPage", { environmentId: studio }]);
    fixture.view = opened(null);
    expect(newBotParams(true)).toEqual(["NewBotPage", {}]);
  });
});
