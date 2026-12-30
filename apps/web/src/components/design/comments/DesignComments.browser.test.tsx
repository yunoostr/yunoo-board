import { EnvironmentRpcUnavailableError } from "@yunoo/client-runtime/rpc";
import {
  type DesignElement,
  DesignElementId,
  EnvironmentId,
  ProjectId,
  ThreadId,
} from "@yunoo/contracts";
import { scopeThreadRef } from "@yunoo/client-runtime/environment";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { toastManager } from "~/components/ui/toast";
import { render } from "../../../../test/render";
import { DesignEditor } from "../DesignEditor";
import type { SentComments } from "@yunoo/client-runtime/state/design-comments";

interface Sent {
  readonly input: Pick<SentComments, "commandId" | "threadId"> & {
    readonly dispatchMode: string;
    readonly message: Pick<SentComments, "messageId" | "text"> & {
      readonly context: Pick<SentComments, "records">;
    };
  };
}
const server = vi.hoisted(() => ({
  phase: "connected",
  designComments: true,
  bot: true,
  startTurn: null as unknown,
}));
const startTurn = vi.fn<(sent: Sent) => Promise<unknown>>();
server.startTurn = startTurn;
vi.mock("~/state/entities", async (original) => ({
  ...(await original<object>()),
  useServerConfigs: () => ({
    get: () => ({
      environment: {
        capabilities: {
          design: true,
          designInMessages: true,
          designComments: server.designComments,
        },
      },
      settings: { designEnabled: true },
    }),
  }),
  useThreadShell: () => ({
    source: server.bot ? { botId: "colette" } : {},
    runtimeMode: "full-access",
    interactionMode: "default",
  }),
}));
vi.mock("~/state/bots", async (original) => ({
  ...(await original<object>()),
  useBotsOf: () => ({
    bots: [
      {
        id: "colette",
        name: "Colette",
        picture: { kind: "yunoo", color: "pink", accessory: "none" },
      },
    ],
  }),
}));
vi.mock("~/state/environments", async (original) => ({
  ...(await original<object>()),
  useEnvironment: () => ({ connection: { phase: server.phase } }),
}));
vi.mock("~/state/use-orchestration-command", () => ({
  useOrchestrationCommand: () => server.startTurn,
}));

const element = (
  name: string,
  type: string,
  parent: string | null,
  props: DesignElement["props"] = {},
): DesignElement => ({
  id: DesignElementId.make(name),
  parentId: parent === null ? null : DesignElementId.make(parent),
  order: name === "cart" ? "a1" : "a0",
  type,
  version: 3,
  props: { name, y: 0, width: 200, height: 200, ...props },
});
const all = (...changed: ReadonlyArray<DesignElement>) =>
  new Map(
    [
      element("first", "page", null),
      element("home", "frame", "first", { x: 0 }),
      element("price", "rectangle", "home", { x: 40, y: 60, width: 80, height: 40 }),
      element("cart", "frame", "first", { x: 300 }),
      ...changed,
    ].map((each) => [each.id as string, each]),
  );
const without = (name: string) => new Map([...all()].filter(([id]) => id !== name));

let threads = 0;
/** A server and a design of its own for a test, which can open the app several times. */
const begin = () => {
  threads += 1;
  server.phase = "connected";
  server.designComments = true;
  server.bot = true;
  startTurn.mockReset();
  startTurn.mockResolvedValue(AsyncResult.success({}));
};
const open = async (width = 1000) => {
  await page.viewport(1280, 720);
  const environmentId = EnvironmentId.make(`here-${threads}`);
  const threadId = ThreadId.make("thread");
  const messages = {
    design: { type: "project", projectId: ProjectId.make("shop") },
    threadId,
    draftTarget: scopeThreadRef(environmentId, threadId),
    canPointAt: true,
  } as const;
  const view = (elements: ReturnType<typeof all>) => (
    <div style={{ display: "flex", width, height: 600 }}>
      <DesignEditor
        environmentId={environmentId}
        fileKey={`${environmentId}:shop`}
        design={{
          file: { format: 1, revision: 1, elements, batches: [] },
          elements,
          failure: null,
          error: null,
          refresh: () => {},
          change: () => {},
          turn: () => null,
          canUndo: false,
          canRedo: false,
        }}
        readOnly={false}
        maximized
        onToggleMaximized={undefined}
        messages={messages}
      />
    </div>
  );
  const screen = await render(view(all()));
  return { ...screen, show: (elements: ReturnType<typeof all>) => screen.rerender(view(elements)) };
};

const tool = () => page.getByRole("button", { name: "Comment", exact: true });
const field = () => page.getByRole("textbox", { name: "Comment" });
const press = async (name: string) => {
  const drawn = () =>
    document.querySelector(`[data-design-element="${name}"], [data-design-frame="${name}"]`);
  await expect.poll(drawn).not.toBeNull();
  await page.elementLocator(drawn()!).click({ force: true, position: { x: 10, y: 12 } });
};
const comment = async (name: string, text: string) => {
  await press(name);
  await field().fill(text);
  await userEvent.keyboard("{Enter}");
  await expect.element(field()).not.toBeInTheDocument();
};
const pins = () =>
  [...document.querySelectorAll("[data-design-comment]")].map(
    (pin) => `${pin.textContent} ${pin.getAttribute("data-design-comment")}`,
  );
const panel = () => page.getByRole("complementary", { name: "Comments" });
const sendButton = () => panel().getByRole("button", { name: "Send to Colette" });
const messageAt = (call: number) => startTurn.mock.calls[call]![0].input;

describe("comments on a design", () => {
  it("go to the bot as one message, and leave the canvas once it has them", async () => {
    begin();
    await using _ = await open();
    await tool().click();
    await comment("home", "Lighter");
    await comment("price", "Bigger");
    await comment("cart", "Say what is in it");
    expect(pins()).toEqual(["1 home", "2 price", "3 cart"]);
    await expect.element(panel().getByText("home, price")).toBeVisible();
    await sendButton().click();
    await expect.poll(pins).toEqual([]);
    expect(startTurn).toHaveBeenCalledTimes(1);
    const { message, dispatchMode, threadId } = messageAt(0);
    expect([dispatchMode, threadId]).toEqual(["queue", "thread"]);
    expect(message.text.replaceAll(/\(yunoo-context[^)]*\)/g, "")).toBe(
      "My comments on the design:\n\n1. [home] Lighter\n2. [price] Bigger\n3. [cart] Say what is in it",
    );
    expect(message.context.records.map(({ elementId }) => elementId)).toEqual([
      "home",
      "price",
      "cart",
    ]);
  });

  it("follow their element, and can be rewritten or removed until then", async () => {
    begin();
    await using screen = await open();
    await tool().click();
    await comment("price", "Bigger");
    await comment("cart", "Darker");
    const place = () => {
      const pin = document.querySelector('[data-design-comment="price"]')!.getBoundingClientRect();
      const drawn = document.querySelector('[data-design-element="price"]')!;
      const box = drawn.getBoundingClientRect();
      return [Math.round(pin.left - box.left), Math.round(pin.bottom - box.top)];
    };
    const before = place();
    await screen.show(
      all(element("price", "rectangle", "home", { x: 90, y: 120, width: 80, height: 40 })),
    );
    expect(place()).toEqual(before);
    await page.getByRole("button", { name: "Comment 1", exact: true }).click();
    await expect.element(field()).toHaveValue("Bigger");
    await field().fill("Smaller");
    await page.getByRole("button", { name: "Save" }).click();
    await expect.element(panel().getByText("Smaller")).toBeVisible();
    await panel().getByRole("button", { name: "Remove comment 2" }).click();
    await expect.poll(pins).toEqual(["1 price"]);
    await sendButton().click();
    await expect.poll(() => startTurn.mock.calls.length).toBe(1);
    expect(messageAt(0).message.text).toContain("Smaller");
    expect(messageAt(0).message.text).not.toContain("Darker");
  });

  it("keep what is being typed when another element is pressed, and drop it on Escape", async () => {
    begin();
    await using _ = await open();
    await tool().click();
    await press("home");
    await field().fill("Lighter");
    await press("cart");
    await expect.element(field()).toHaveValue("");
    expect(pins()).toEqual(["1 home", "2 cart"]);
    await field().fill("Never mind");
    await userEvent.keyboard("{Escape}");
    await expect.poll(pins).toEqual(["1 home"]);
    await press("cart");
    await field().fill("Darker");
    await sendButton().click();
    await expect.poll(pins).toEqual([]);
    expect(messageAt(0).message.text).toMatch(/Lighter\n2\. .*Darker$/);
    expect(startTurn).toHaveBeenCalledTimes(1);
  });

  it("go again as the very same message when the server did not answer", async () => {
    begin();
    startTurn.mockResolvedValueOnce(
      AsyncResult.failure(
        Cause.fail(
          new EnvironmentRpcUnavailableError({
            environmentId: EnvironmentId.make("here"),
            message: "No answer",
          }),
        ),
      ),
    );
    {
      await using _ = await open();
      await tool().click();
      await comment("home", "Lighter");
      await sendButton().click();
      await expect.element(panel().getByText(/has not answered/)).toBeVisible();
      await expect
        .element(panel().getByRole("button", { name: "Remove comment 1" }))
        .toBeDisabled();
      server.phase = "backoff";
    }
    // The app is opened again before the server is back.
    await using screen = await open();
    await expect.poll(pins).toEqual(["1 home"]);
    expect(startTurn).toHaveBeenCalledTimes(1);
    server.phase = "connected";
    await screen.show(all());
    await expect.poll(pins).toEqual([]);
    expect(startTurn).toHaveBeenCalledTimes(2);
    expect(messageAt(1)).toEqual(messageAt(0));
  });

  it("stay when the server refuses them, and can be sent again as a new message", async () => {
    begin();
    startTurn.mockResolvedValueOnce(AsyncResult.failure(Cause.fail(new Error("Thread archived"))));
    const told = vi.spyOn(toastManager, "add");
    await using _ = await open();
    await tool().click();
    await comment("home", "Lighter");
    await sendButton().click();
    await expect.poll(() => told.mock.calls.length).toBe(1);
    expect(told.mock.calls[0]![0]).toMatchObject({
      title: "Your comments were not sent",
      description: "Thread archived",
    });
    expect(pins()).toEqual(["1 home"]);
    await sendButton().click();
    await expect.poll(pins).toEqual([]);
    expect(messageAt(1).commandId).not.toBe(messageAt(0).commandId);
  });

  it("stay here, unsent, when their element is deleted", async () => {
    begin();
    await using screen = await open();
    await tool().click();
    await comment("home", "Lighter");
    await comment("cart", "Darker");
    await screen.show(without("cart"));
    await expect.poll(pins).toEqual(["1 home"]);
    await expect.element(panel().getByText(/This element was deleted/)).toBeVisible();
    await sendButton().click();
    await expect.poll(pins).toEqual([]);
    expect(messageAt(0).message.context.records).toHaveLength(1);
    await expect.element(panel().getByText("Darker")).toBeVisible();
    await expect.element(sendButton()).toBeDisabled();
  });

  it("wait for a bot, and are not offered by a server that would not hold it to them", async () => {
    begin();
    server.bot = false;
    await using screen = await open();
    await tool().click();
    await comment("home", "Lighter");
    await expect.element(panel().getByText(/Only a bot can open a design/)).toBeVisible();
    await expect.element(sendButton()).not.toBeInTheDocument();
    server.designComments = false;
    await screen.show(all());
    await expect.element(tool()).not.toBeInTheDocument();
    expect(pins()).toEqual([]);
  });
});
