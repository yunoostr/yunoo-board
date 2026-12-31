import { DEFAULT_CLIENT_SETTINGS, EnvironmentId, ProjectId } from "@yunoo/contracts";
import type { AnyRouter } from "@tanstack/react-router";
import { describe, expect, it, vi } from "vite-plus/test";

import * as commandPalette from "../commandPaletteBus";
import { startNewMessage } from "../hooks/startNewMessage";
import * as newThread from "../hooks/useHandleNewThread";
import * as scratchProject from "../hooks/useScratchProject";
import * as settings from "../hooks/useSettings";
import * as storage from "../hooks/useLocalStorage";
import * as threadActions from "../lib/chatThreadActions";
import * as entities from "../state/entities";
import * as projectsState from "../state/projects";
import { Atom } from "effect/reactivity";
import type { Project } from "../types";
import { installChatRouteCommands } from "./chatRouteCommands";
import * as dispatcher from "./dispatcher";

function project(id: string): Project {
  return {
    id: ProjectId.make(id),
    environmentId: EnvironmentId.make("local"),
    title: id,
    workspaceRoot: `/projects/${id}`,
    repositoryIdentity: null,
    defaultModelSelection: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    scripts: [],
  };
}

describe("new thread commands", () => {
  it("starts a local thread on the last project used", () => {
    using _settings = vi
      .spyOn(settings, "getClientSettings")
      .mockReturnValue(DEFAULT_CLIENT_SETTINGS);
    using _projects = vi
      .spyOn(entities, "readProjects")
      .mockReturnValue([project("active"), project("idle")]);
    using _ready = vi
      .spyOn(projectsState, "defaultProjectFallbackReadyAtom")
      .mockReturnValue(Atom.make(true));
    using storedProject = vi.spyOn(storage, "getLocalStorageItem").mockReturnValue("local:active");
    using openPicker = vi.spyOn(commandPalette, "openCommandPalette").mockImplementation(() => {});
    using startLocal = vi.spyOn(threadActions, "startNewThreadFromContext").mockResolvedValue(true);
    using register = vi.spyOn(dispatcher, "registerCommands").mockReturnValue(() => {});
    const router = { state: { matches: [] } } as unknown as AnyRouter;
    using stack = new DisposableStack();
    stack.defer(installChatRouteCommands(router));
    const commands = register.mock.calls[0]![0];
    const event = {
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    } as unknown as KeyboardEvent;

    storedProject.mockReturnValue("local:idle");
    commands["chat.newLocal"]!(event);

    expect(openPicker).not.toHaveBeenCalled();
    expect(startLocal).toHaveBeenCalledOnce();
    expect(startLocal.mock.calls[0]![0].defaultProjectRef).toEqual({
      environmentId: "local",
      projectId: "idle",
    });
  });

  it("starts on the last project used, without asking", () => {
    using _stored = vi.spyOn(storage, "getLocalStorageItem").mockReturnValue("local:active");
    using _settings = vi
      .spyOn(settings, "getClientSettings")
      .mockReturnValue(DEFAULT_CLIENT_SETTINGS);
    using _projects = vi
      .spyOn(entities, "readProjects")
      .mockReturnValue([project("active"), project("idle")]);
    using openPicker = vi.spyOn(commandPalette, "openCommandPalette").mockImplementation(() => {});
    const handleNewThread = vi.fn(async () => {});
    using _handler = vi
      .spyOn(newThread, "createNewThreadHandler")
      .mockReturnValue(handleNewThread as never);
    using register = vi.spyOn(dispatcher, "registerCommands").mockReturnValue(() => {});
    const router = { state: { matches: [] } } as unknown as AnyRouter;
    using stack = new DisposableStack();
    stack.defer(installChatRouteCommands(router));

    register.mock.calls[0]![0]["chat.new"]!({
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    } as unknown as KeyboardEvent);

    expect(openPicker).not.toHaveBeenCalled();
    expect(handleNewThread).toHaveBeenCalledWith({ environmentId: "local", projectId: "active" });
  });

  it.each([
    { scratch: "local", picker: false },
    { scratch: null, picker: true },
  ])("a new message with no project left, scratch on $scratch: picker=$picker", async (given) => {
    using _projects = vi
      .spyOn(entities, "readProjects")
      .mockReturnValue([{ ...project("old"), archivedAt: "2026-01-02T00:00:00.000Z" }]);
    using _stored = vi.spyOn(storage, "getLocalStorageItem").mockReturnValue(null);
    using openPicker = vi.spyOn(commandPalette, "openCommandPalette").mockImplementation(() => {});
    const startScratchThread = vi.fn(async () => {});
    using _scratch = vi.spyOn(scratchProject, "scratchProjectActionsNow").mockReturnValue({
      scratchEnvironmentId: () => given.scratch as EnvironmentId | null,
      startScratchThread,
    } as never);
    const handleNewThread = vi.fn();

    await startNewMessage(handleNewThread);
    expect(handleNewThread).not.toHaveBeenCalled();
    expect(openPicker).toHaveBeenCalledTimes(given.picker ? 1 : 0);
    expect(startScratchThread).toHaveBeenCalledTimes(given.picker ? 0 : 1);
  });
});
