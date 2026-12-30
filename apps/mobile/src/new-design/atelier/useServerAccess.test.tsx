import type { AccessDraft, AtelierServer } from "@yunoo/client-runtime/atelier/servers";
import { EnvironmentId, type McpServerAccess } from "@yunoo/contracts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";

const server = vi.hoisted(() => ({ answer: (): void => {} }));

vi.mock("../../state/server", () => ({ serverEnvironment: { setMcpServerAccess: {} } }));
vi.mock("./serverTexts", () => ({ useServerAccessProblem: () => () => "refused" }));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => () =>
    new Promise((resolve) => {
      server.answer = () => resolve({ _tag: "Success", value: undefined });
    }),
}));

import { useServerAccess } from "./useServerAccess";

const nobody: McpServerAccess = { bots: [], withoutBot: false };
const draft: AccessDraft = { everyone: false, chosen: [], withoutBot: false };
const glaze = (access: McpServerAccess | undefined): AtelierServer => ({
  name: "glaze",
  label: "Glaze",
  status: undefined,
  config: {
    enabled: true,
    transport: { type: "stdio", command: "glaze", args: [], env: {} },
    ...(access === undefined ? {} : { access }),
  },
});

const page = document.createElement("div");
let root = createRoot(page);
function Access(props: { readonly saved: McpServerAccess | undefined }) {
  const view = useServerAccess(EnvironmentId.make("studio"), glaze(props.saved));
  return (
    <button onClick={() => view.save(draft)}>
      {view.access === undefined ? "everyone" : "restricted"}
    </button>
  );
}
const save = () => act(async () => page.querySelector("button")?.click());
const settingsSay = (saved: McpServerAccess | undefined) =>
  act(async () => root.render(<Access saved={saved} />));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(page);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

it("shows what was just saved until the settings move, and never again", async () => {
  await settingsSay(undefined);
  await save();
  await act(async () => server.answer());
  expect(page.textContent).toBe("restricted");
  await settingsSay(nobody);
  expect(page.textContent).toBe("restricted");
  // Given back to everyone from a computer: the settings have the value they had before the save.
  await settingsSay(undefined);
  expect(page.textContent).toBe("everyone");
});

it("leaves out an answer that comes after the settings moved and came back", async () => {
  await settingsSay(undefined);
  await save();
  await settingsSay(nobody);
  await settingsSay(undefined);
  await act(async () => server.answer());
  expect(page.textContent).toBe("everyone");
});
