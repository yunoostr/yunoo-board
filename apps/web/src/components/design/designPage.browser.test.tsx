import {
  type DesignElement,
  DesignElementId,
  EnvironmentId,
  ProjectId,
  ThreadId,
} from "@yunoo/contracts";
import { useSyncExternalStore } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { act, render } from "../../../test/render";
import { DraftId } from "~/composerDraftStore";
import { DesignPanel } from "./DesignPanel";

interface Worked {
  readonly pageId: string | null;
}
const server = vi.hoisted(() => ({
  elements: new Map<string, unknown>(),
  /** By thread. Undefined while the server did not answer. */
  worked: {} as Record<string, unknown>,
  knowsPages: true,
  phase: "connected",
  told: new Set<() => void>(),
}));

vi.mock("~/state/design", () => ({
  designEnvironment: {
    file: () => "file",
    workedPage: ({ input }: { input: { threadId: string } }) => `worked:${input.threadId}`,
    apply: "apply",
  },
}));
vi.mock("~/state/query", async (original) => ({
  ...(await original<object>()),
  useEnvironmentQuery: (asked: string | null) => {
    const listen = (told: () => void) => {
      server.told.add(told);
      return () => server.told.delete(told);
    };
    const elements = useSyncExternalStore(listen, () => server.elements);
    const worked = useSyncExternalStore(
      listen,
      () => server.worked[asked?.slice("worked:".length) ?? ""],
    );
    const file = { format: 1, revision: elements.size, batches: [], elements };
    const data = asked === "file" ? file : asked?.startsWith("worked:") ? (worked ?? null) : null;
    return { data, error: null, failure: null, isSuccess: data !== null, refresh: () => {} };
  },
}));
vi.mock("~/state/environments", async (original) => ({
  ...(await original<object>()),
  useEnvironment: () => ({ connection: { phase: server.phase } }),
}));
vi.mock("~/state/use-atom-command", () => ({ useAtomCommand: () => async () => null }));
vi.mock("~/state/entities", async (original) => ({
  ...(await original<object>()),
  useServerConfigs: () => ({
    get: () => ({ environment: { capabilities: { designWorkedPage: server.knowsPages } } }),
  }),
}));

const element = (name: string, type: string, parent: string | null, order: string) =>
  ({
    id: DesignElementId.make(name),
    parentId: parent === null ? null : DesignElementId.make(parent),
    order,
    type,
    version: 1,
    props: { name, x: 0, y: 0, width: 200, height: 200 },
  }) satisfies DesignElement;
/** Pages in this order, each with a frame of its own unless it is said to be empty. */
const pages = (...names: ReadonlyArray<string>) =>
  new Map(
    names.flatMap((name, at) => {
      const id = name.replace(" (empty)", "");
      const own = element(id, "page", null, `a${at}`);
      const frame = element(`on-${id}`, "frame", id, "a0");
      return (id === name ? [own, frame] : [own]).map((each) => [each.id as string, each] as const);
    }),
  );
const tell = (change: () => void) =>
  act(() => {
    change();
    for (const told of server.told) told();
  });

let files = 0;
const reset = (elements: Map<string, unknown>, worked: Record<string, Worked> = {}) => {
  files += 1;
  server.elements = elements;
  server.worked = worked;
  server.knowsPages = true;
  server.phase = "connected";
};
const panel = (thread: string, projectId: ProjectId | null = ProjectId.make("project")) => (
  <div style={{ display: "flex", width: 1150, height: 600 }}>
    <DesignPanel
      key={thread}
      environmentId={EnvironmentId.make(`page-${files}`)}
      state="on"
      threadId={ThreadId.make(thread)}
      projectId={projectId}
      threadStarted
      draftTarget={DraftId.make("draft")}
      conversation={null}
      maximized
      onToggleMaximized={() => {}}
    />
  </div>
);
const shown = () =>
  [...document.querySelectorAll<HTMLElement>("[data-design-element]")].map(
    ({ dataset }) => dataset.designElement,
  );
const goTo = (name: string) => page.getByRole("button", { name, exact: true }).click();

describe("the page a design opens on", () => {
  it.each([null, ProjectId.make("project")])(
    "is the bot's last one (project: %s)",
    async (project) => {
      reset(pages("first", "home"), { thread: { pageId: "home" } });
      await using _ = await render(panel("thread", project));
      await expect.poll(shown).toEqual(["on-home"]);
    },
  );

  it("shows no other page while it is not known", async () => {
    reset(pages("first", "home"));
    await using _ = await render(panel("thread"));
    expect(shown()).toEqual([]);
    await tell(() => {
      server.worked = { thread: { pageId: "home" } };
    });
    await expect.poll(shown).toEqual(["on-home"]);
  });

  it("follows the bot from an empty page only", async () => {
    reset(pages("first (empty)"), { thread: { pageId: null } });
    await using _ = await render(panel("thread"));
    await tell(() => {
      server.elements = pages("first (empty)", "home");
      server.worked = { thread: { pageId: "home" } };
    });
    await expect.poll(shown).toEqual(["on-home"]);
    await tell(() => {
      server.elements = pages("first (empty)", "home", "shop");
      server.worked = { thread: { pageId: "shop" } };
    });
    expect(shown()).toEqual(["on-home"]);
  });

  it("stays the one a person chose in this thread, and not in another", async () => {
    reset(pages("first", "home", "shop"), {
      thread: { pageId: "home" },
      other: { pageId: "shop" },
      quiet: { pageId: null },
    });
    await using screen = await render(panel("thread"));
    await expect.poll(shown).toEqual(["on-home"]);
    await goTo("first");
    await expect.poll(shown).toEqual(["on-first"]);
    await screen.rerender(panel("other"));
    await expect.poll(shown).toEqual(["on-shop"]);
    // No bot drew from this one: the page the file was last open on.
    await screen.rerender(panel("quiet"));
    await expect.poll(shown).toEqual(["on-first"]);
    await screen.rerender(panel("thread"));
    await expect.poll(shown).toEqual(["on-first"]);
  });

  it("does not wait for a server that is away", async () => {
    reset(pages("first", "home"));
    server.phase = "offline";
    await using _ = await render(panel("thread"));
    await expect.poll(shown).toEqual(["on-first"]);
    // Its answer moves nobody once it is back.
    await tell(() => {
      server.phase = "connected";
      server.worked = { thread: { pageId: "home" } };
    });
    expect(shown()).toEqual(["on-first"]);
  });

  it("is the first one with a server that does not tell", async () => {
    reset(pages("first", "home"));
    server.knowsPages = false;
    await using _ = await render(panel("thread"));
    await expect.poll(shown).toEqual(["on-first"]);
  });
});
