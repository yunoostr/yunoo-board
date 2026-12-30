import { EnvironmentId } from "@yunoo/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vite-plus/test";

const machine = vi.hoisted(() => ({ appsEnabled: true, canWrite: true, asked: [] as string[] }));

vi.mock("gt-react-native", () => ({ useGT: () => String.raw }));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => true }));
vi.mock("../useRefreshOnReturn", () => ({ useRefreshOnReturn: () => {} }));
vi.mock("../../state/assets", () => ({ useAssetUrlState: () => ({ _tag: "Loading" }) }));
vi.mock("../../state/bot-directory", () => ({ botEnvironmentsAtom: "bots" }));
vi.mock("../../state/bots", () => ({ botEnvironment: {} }));
vi.mock("../../state/session", () => ({ useEnvironmentScope: () => machine.canWrite }));
vi.mock("../../state/entities", () => ({
  useEnvironmentServerConfig: (id: string | null) =>
    id === null
      ? null
      : {
          environment: { capabilities: { apps: true, mcpServerAccess: true } },
          settings: {
            appsEnabled: machine.appsEnabled,
            mcpServers: {
              glaze: { enabled: true, transport: { type: "stdio", command: "glaze", args: [] } },
            },
          },
        },
}));
vi.mock("../../state/apps", () => ({
  appEnvironment: { accounts: () => "accounts", catalog: () => "catalog" },
}));
vi.mock("../../state/issueTrackers", () => ({
  issueTrackerEnvironment: { connections: () => "trackers" },
}));
vi.mock("../../state/sourceControl", () => ({
  sourceControlEnvironment: { discovery: () => "hosts" },
}));
vi.mock("../../state/server", () => ({
  serverEnvironment: {
    mcpGatewayServers: () => "servers",
    setMcpServerAccess: { permissionAtom: () => "may" },
  },
}));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: (atom: string | null) => {
    if (atom !== null) machine.asked.push(atom);
    return { data: null, error: null, isPending: false, refresh: () => {} };
  },
}));

import { useAtelierShown } from "./useAtelier";

function Shown() {
  const { apps, servers } = useAtelierShown(EnvironmentId.make("studio"));
  return [...apps.own, ...apps.others]
    .map(({ slug }) => slug)
    .concat(servers.servers.map(({ name }) => name))
    .join(" ");
}

beforeEach(() => {
  machine.appsEnabled = true;
  machine.canWrite = true;
  machine.asked = [];
});

it("shows the known apps and the servers added by hand once the apps are on", () => {
  const shown = renderToStaticMarkup(<Shown />).split(" ");
  expect(shown).toEqual(expect.arrayContaining(["linear", "github", "notion", "glaze"]));
  expect(machine.asked).toContain("accounts");
});

it.each([
  ["the apps are off", { appsEnabled: false }],
  ["this device may not change the settings", { canWrite: false }],
])("shows and asks for nothing while %s", (_, state) => {
  Object.assign(machine, state);
  expect(renderToStaticMarkup(<Shown />)).toBe("");
  expect(machine.asked).toEqual([]);
});
