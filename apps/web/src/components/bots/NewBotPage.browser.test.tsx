import type { EnvironmentId } from "@yunoo/contracts";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";

const create = vi.hoisted(() => vi.fn());
const MAC = "mac" as EnvironmentId;

vi.mock(import("~/state/bots"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentBots: () => ({ entries: [], loaded: true, answered: [MAC] }),
  useBotCreation: () => ({
    options: [{ environmentId: MAC, label: "This Mac", canCreate: true }],
    environmentId: MAC,
    environmentLabel: "This Mac",
    showChoice: false,
    showEnvironment: false,
  }),
}));

vi.mock(import("~/state/use-atom-command"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAtomCommand: () => create as never,
}));

import { useBotDraftStore } from "~/state/botDraft";
import { SidebarProvider } from "../ui/sidebar";
import { NewBotPage } from "./NewBotPage";

const page = (accessory?: "headphones") => (
  <SidebarProvider>
    <NewBotPage role="" color="#38a8f5" accessory={accessory} />
  </SidebarProvider>
);

it("draws the accessory once, shows it, and creates the bot with it whatever the role", async () => {
  create.mockReset().mockResolvedValue(AsyncResult.success({ id: "camille" }));
  using random = vi.spyOn(Math, "random").mockReturnValue(0.6);
  await using screen = await render(page());
  const drawn = screen.getByRole("radio", { name: "Flask" });
  await expect.element(drawn).toBeChecked();
  random.mockReturnValue(0);
  await screen.getByRole("textbox", { name: "Role" }).fill("Designer");
  await expect.element(drawn).toBeChecked();
  expect(useBotDraftStore.getState().draft?.accessory).toBe("flask");

  await screen.getByRole("button", { name: "Create the bot" }).click();
  expect(create.mock.calls[0]?.[0].input).toMatchObject({
    role: "Designer",
    picture: { color: "#38a8f5", accessory: "magnifier", look: { accessory: "flask" } },
  });
});

it("opens on the accessory of the template it was given", async () => {
  using _random = vi.spyOn(Math, "random").mockReturnValue(0.99);
  await using screen = await render(page("headphones"));
  await expect.element(screen.getByRole("radio", { name: "Headphones" })).toBeChecked();
});
