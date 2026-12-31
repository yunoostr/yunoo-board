import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId } from "@yunoo/contracts";
import { Atom, AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../test/render";
import { ProjectFavicon, type ProjectFaviconProject } from "./ProjectFavicon";
import "../index.css";

const state = vi.hoisted(() => ({
  favicon: undefined as Atom.Atom<string | null> | undefined,
  faviconByCwd: new Map<string, Atom.Atom<string | null>>(),
  refresh: (() => {}) as () => void,
  catalogueLoaded: false,
}));
vi.mock(import("../icons/projectIcons"), async (importOriginal) => {
  state.catalogueLoaded = true;
  return importOriginal();
});
vi.mock(import("../state/assets"), () => ({
  projectFaviconUrlAtom: (target: { readonly cwd: string }) => {
    const byCwd = state.faviconByCwd.get(target.cwd);
    if (byCwd) return byCwd;
    if (!state.favicon) throw new Error("Favicon resource not configured");
    return state.favicon;
  },
  refreshProjectFaviconUrl: () => state.refresh(),
}));

it("asks for a new URL when a remote icon's URL stops loading", async () => {
  const registry = AtomRegistry.make();
  const favicon = Atom.make<string | null>("http://127.0.0.1:9/api/assets/expired/favicon.svg");
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1"/></svg>';
  const freshUrl = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  state.favicon = favicon;
  state.refresh = () => registry.set(favicon, freshUrl);
  const project: ProjectFaviconProject = {
    environmentId: EnvironmentId.make("test"),
    workspaceRoot: "/project",
    title: "Project",
    faviconPath: null,
    projectIcon: null,
  };
  try {
    await using screen = await render(
      <RegistryContext value={registry}>
        <ProjectFavicon project={project} />
      </RegistryContext>,
    );
    await expect
      .poll(() => screen.container.querySelector("img:not(.hidden)")?.getAttribute("src"))
      .toBe(freshUrl);
  } finally {
    URL.revokeObjectURL(freshUrl);
    registry.dispose();
  }
});

it("loads the icon catalogue for a chosen icon, and not for the chats project's own", async () => {
  const withIcon = (name: string): ProjectFaviconProject => ({
    environmentId: EnvironmentId.make("test"),
    workspaceRoot: `/${name}`,
    title: "Project",
    faviconPath: null,
    projectIcon: { kind: "lucide", name, color: "blue" },
  });
  await using chats = await render(<ProjectFavicon project={withIcon("message-square-dashed")} />);
  await expect
    .poll(() => chats.container.querySelector(".lucide-message-square-dashed"))
    .toBeTruthy();
  expect(state.catalogueLoaded).toBe(false);

  await using rocket = await render(<ProjectFavicon project={withIcon("rocket")} />);
  await expect
    .poll(() => rocket.container.querySelector(".lucide-rocket"), { timeout: 10_000 })
    .toBeTruthy();
  expect(state.catalogueLoaded).toBe(true);
});
