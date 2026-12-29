import type { Bot, BotId, EnvironmentId } from "@yunoo/contracts";
import { botLookOf, botPictureOf } from "@yunoo/shared/botLook";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";

const commands = vi.hoisted(() => ({
  create: vi.fn(),
  setPicture: vi.fn(),
  createSkill: vi.fn(),
  toast: vi.fn(),
}));
const team = vi.hoisted(() => ({ entries: new Array<{ environmentId: string; bot: Bot }>() }));
const MAC = "mac" as EnvironmentId;

vi.mock(import("~/state/bots"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentBots: () => ({ entries: team.entries as never, loaded: true, answered: [MAC] }),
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
  // Compared on render: loading the bots' state here would wait for this very module.
  useAtomCommand: (command: object) =>
    (command === botEnvironment.create
      ? commands.create
      : command === botEnvironment.setPicture
        ? commands.setPicture
        : commands.createSkill) as never,
}));

vi.mock(import("../ui/toast"), async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    toastManager: { ...original.toastManager, add: commands.toast },
  };
});

import { useBotDraftStore } from "~/state/botDraft";
import { botEnvironment } from "~/state/bots";
import { SidebarProvider } from "../ui/sidebar";
import { NewBotPage } from "./NewBotPage";

/** Opens the page beside `entries`, with a server that takes everything. */
const openPage = async (
  props: Partial<Parameters<typeof NewBotPage>[0]> = {},
  entries: typeof team.entries = [],
) => {
  team.entries = entries;
  commands.create.mockReset().mockResolvedValue(AsyncResult.success({ id: "zoe", name: "Zoé" }));
  commands.setPicture.mockReset().mockResolvedValue(AsyncResult.success({ id: "zoe" }));
  commands.createSkill.mockReset().mockResolvedValue(AsyncResult.success({ name: "skill" }));
  commands.toast.mockReset();
  return render(
    <SidebarProvider>
      <NewBotPage role="" color="#38a8f5" {...props} />
    </SidebarProvider>,
  );
};

const bot = (name: string, picture: Bot["picture"]): Bot => ({
  id: name.toLowerCase() as BotId,
  name,
  role: "",
  picture,
  projects: [],
  model: null,
  effort: null,
  permissions: "full-access",
  skills: [],
  mergesAlone: false,
  createdAt: "2026-12-29T10:00:00.000Z",
  updatedAt: "2026-12-29T10:00:00.000Z",
});

const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  ),
  (char) => char.charCodeAt(0),
);

it("composes a bot with the keyboard alone and creates it with the face of the preview", async () => {
  await using screen = await openPage({ accessory: "headphones" });
  await expect.element(screen.getByRole("textbox", { name: "Its name" })).toHaveFocus();
  await userEvent.keyboard("Zoé{Tab}English lessons{Tab}");
  // The moods: only looked at, never saved.
  await userEvent.keyboard("{ArrowRight}{Enter}{Tab}");
  await expect.element(screen.getByRole("radio", { name: "Round" })).toHaveFocus();
  await userEvent.keyboard("{ArrowRight}{Tab}{ArrowDown}{Tab}{ArrowRight}");
  await expect.element(screen.getByRole("radio", { name: "Drop" })).toBeChecked();
  await expect.element(screen.getByRole("radio", { name: "Lagoon" })).toBeChecked();
  await expect.element(screen.getByRole("radio", { name: "Hard hat" })).toBeChecked();
  await userEvent.keyboard("{Tab}{Tab}{Tab}{Tab}");
  await expect.element(screen.getByRole("button", { name: "Create Zoé" })).toHaveFocus();
  await userEvent.keyboard("{Enter}");

  await vi.waitFor(() => expect(commands.create.mock.calls.length).toBe(1));
  const { input } = commands.create.mock.calls[0]![0];
  expect(input).toMatchObject({ name: "Zoé", role: "English lessons" });
  expect(botLookOf(input.picture)).toEqual({
    shape: "drop",
    color: "#3fb8a1",
    accessory: "hardhat",
  });
  expect(commands.setPicture).not.toHaveBeenCalled();
});

it("keeps the shape, the color and the accessory whatever the role", async () => {
  using random = vi.spyOn(Math, "random").mockReturnValue(0.6);
  await using screen = await openPage();
  const drawnAccessory = screen.getByRole("radio", { name: "Flask" });
  await expect.element(drawnAccessory).toBeChecked();
  random.mockReturnValue(0);
  const role = screen.getByRole("textbox", { name: "Its role" });
  await expect.element(role).toHaveAttribute("placeholder", "For example: SEO expert");
  for (const text of ["Designer", "Backend developer", ""]) {
    await role.fill(text);
    expect(useBotDraftStore.getState().draft).toMatchObject({
      role: text,
      shape: "round",
      color: "#38a8f5",
      accessory: "flask",
    });
  }
});

it("shows who already wears a color, and still lets it be picked", async () => {
  const entries = [
    {
      environmentId: MAC,
      bot: bot("Otto", botPictureOf({ color: "#f3cb3e", accessory: "cap" })),
    },
    {
      environmentId: "vps",
      bot: bot("Lila", botPictureOf({ color: "#8b5cf6", accessory: "beret" })),
    },
  ];
  await using screen = await openPage({}, entries);
  const lemon = screen.getByRole("radio", { name: "Lemon, already worn by Otto" });
  await lemon.click();
  await expect.element(lemon).toBeChecked();
  // Lila lives on another machine: not in this bot's team.
  await expect
    .element(screen.getByRole("radio", { name: "Violet", exact: true }))
    .toBeInTheDocument();
  const row = screen.getByRole("list", { name: "Next to your team" });
  expect(
    row
      .getByRole("listitem")
      .elements()
      .map((item) => item.textContent),
  ).toEqual(["Otto", "New bot"]);
});

it("draws another look at random without touching the name or the role", async () => {
  await using screen = await openPage({ role: "Team lead", accessory: "beret" });
  await screen.getByRole("textbox", { name: "Its name" }).fill("Zoé");
  const before = useBotDraftStore.getState().draft!;
  await screen.getByRole("button", { name: "Surprise me" }).click();
  const after = useBotDraftStore.getState().draft!;
  expect(after).toMatchObject({ name: "Zoé", role: "Team lead" });
  for (const part of ["shape", "color", "accessory"] as const) {
    expect(after[part]).not.toBe(before[part]);
  }
  expect(screen.getByRole("status").element().textContent?.split(", ")).toHaveLength(3);
});

it("creates the bot, then gives it the imported photo", async () => {
  await using screen = await openPage();
  const input = screen.container.querySelector<HTMLInputElement>('input[type="file"]')!;
  await userEvent.upload(input, new File([PNG], "zoe.png", { type: "image/png" }));
  await expect.element(screen.getByRole("button", { name: "Remove the photo" })).toBeVisible();
  const src = screen.container.querySelector("form img")!.getAttribute("src");
  await expect.element(screen.getByRole("radio", { name: "Round" })).not.toBeChecked();
  await screen.getByRole("button", { name: "Create the bot" }).click();
  await vi.waitFor(() => expect(commands.setPicture.mock.calls.length).toBe(1));
  expect(commands.create).toHaveBeenCalledTimes(1);
  expect(commands.setPicture.mock.calls[0]![0]).toEqual({
    environmentId: MAC,
    input: { id: "zoe", picture: { kind: "image", dataUrl: src } },
  });
});

it("drops the photo for a look, and refuses a file that is not a picture", async () => {
  await using screen = await openPage();
  const input = screen.container.querySelector<HTMLInputElement>('input[type="file"]')!;
  await userEvent.upload(input, new File(["nope"], "zoe.png", { type: "image/png" }));
  await expect
    .element(screen.getByRole("alert"))
    .toHaveTextContent("This file can't be read as a picture. Pick a PNG, JPEG or WebP image.");
  await userEvent.upload(
    input,
    new File([new Uint8Array(2 * 1024 * 1024 + 1)], "big.png", { type: "image/png" }),
  );
  await expect
    .element(screen.getByRole("alert"))
    .toHaveTextContent("The picture is larger than 2 MB.");
  await userEvent.upload(input, new File([PNG], "zoe.png", { type: "image/png" }));
  await expect.element(screen.getByRole("button", { name: "Remove the photo" })).toBeVisible();
  await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
  await screen.getByRole("radio", { name: "Flower" }).click();
  await expect.element(screen.getByRole("button", { name: "Import a photo" })).toBeVisible();
  await screen.getByRole("button", { name: "Create the bot" }).click();
  await vi.waitFor(() => expect(commands.create.mock.calls.length).toBe(1));
  expect(commands.setPicture).not.toHaveBeenCalled();
});

it("says what is missing when the photo or a skill cannot be added, without a second bot", async () => {
  const failure = AsyncResult.failure(Cause.fail(new Error("Disk full")));
  await using screen = await openPage({ template: "team-lead" });
  commands.setPicture.mockResolvedValue(failure);
  commands.createSkill.mockResolvedValueOnce(failure);
  const input = screen.container.querySelector<HTMLInputElement>('input[type="file"]')!;
  await userEvent.upload(input, new File([PNG], "zoe.png", { type: "image/png" }));
  await expect.element(screen.getByRole("button", { name: "Remove the photo" })).toBeVisible();
  await screen.getByRole("button", { name: "Create Hugo" }).click();
  await vi.waitFor(() => expect(commands.createSkill.mock.calls.length).toBe(3));
  await vi.waitFor(() =>
    expect(commands.toast.mock.calls.map(([toast]) => toast.title)).toEqual([
      "Zoé was created without its photo",
      "Zoé was created without the skill split-issue",
    ]),
  );
  expect(commands.create).toHaveBeenCalledTimes(1);
  expect(commands.create.mock.calls[0]![0].input.instructions).toContain("You lead the team");
});

it("locks what is on screen while the bot is created, and creates one bot for two clicks", async () => {
  const answer = Promise.withResolvers<AsyncResult.AsyncResult<{ id: string }, Error>>();
  await using screen = await openPage();
  commands.create.mockReturnValue(answer.promise);
  const button = screen.getByRole("button", { name: "Create the bot" });
  await button.dblClick();
  await expect.element(screen.getByRole("textbox", { name: "Its name" })).toBeDisabled();
  await expect.element(screen.getByRole("radio", { name: "Drop" })).toBeDisabled();
  await expect.element(screen.getByRole("button", { name: "Surprise me" })).toBeDisabled();
  expect(commands.create).toHaveBeenCalledTimes(1);
  answer.resolve(AsyncResult.failure(Cause.fail(new Error("Disk full"))));
  await expect.element(screen.getByRole("alert")).toBeVisible();
  await expect.element(screen.getByRole("textbox", { name: "Its name" })).toBeEnabled();
});

it("adds nothing when the page is left without creating", async () => {
  await using screen = await openPage();
  await screen.getByRole("textbox", { name: "Its name" }).fill("Zoé");
  expect(useBotDraftStore.getState().draft?.name).toBe("Zoé");
  await screen.unmount();
  expect(useBotDraftStore.getState().draft).toBeNull();
  expect(commands.create).not.toHaveBeenCalled();
});
