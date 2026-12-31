import { spaceView } from "@yunoo/client-runtime/state/open-space";
import { shownSpaces } from "@yunoo/client-runtime/state/spaces";
import {
  type Bot,
  type BotId,
  type EnvironmentId,
  type SkillLibrary,
  SpaceId,
} from "@yunoo/contracts";
import { botLookOf, botPictureOf } from "@yunoo/shared/botLook";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { render } from "../../../../test/render";

const HOME = "home" as EnvironmentId;
const VPS = "vps" as EnvironmentId;
const commands = vi.hoisted(() => ({
  create: vi.fn(),
  setPicture: vi.fn(),
  createSkill: vi.fn(),
  toast: vi.fn(),
}));
const machines = vi.hoisted(() => ({ several: false, spaces: false }));
const felix = {
  id: "felix" as BotId,
  name: "Felix",
  role: "Potter",
  picture: botPictureOf({ color: "#f3cb3e", accessory: "cap" }),
  projects: [],
  model: null,
  effort: null,
  permissions: "full-access",
  skills: [],
  mergesAlone: false,
  createdAt: "2026-12-10T00:00:00.000Z",
  updatedAt: "2026-12-10T00:00:00.000Z",
} satisfies Bot;
const skill = (name: string, botId?: BotId): SkillLibrary[number] => ({
  name,
  description: `How to ${name}`,
  category: "other",
  versions: [
    {
      path: `/skills/${name}/SKILL.md`,
      source: "claude",
      origin: "home",
      ...(botId === undefined ? {} : { botId }),
    },
  ],
  botIds: [],
});

vi.mock(import("~/state/bots"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironmentBots: () => ({
    entries: [{ environmentId: HOME, bot: felix }],
    loaded: true,
    answered: [HOME],
  }),
  useSkillLibrary: () =>
    ({
      data: [skill("price-a-piece"), skill("split-issue"), skill("felix-only", felix.id)],
      error: null,
    }) as never,
  useBotCreation: (chosen) => ({
    options: [
      { environmentId: HOME, label: "This Mac", canCreate: true },
      { environmentId: VPS, label: "Server", canCreate: true },
    ],
    environmentId: chosen ?? HOME,
    environmentLabel: chosen === VPS ? "Server" : "This Mac",
    showChoice: machines.several,
    showEnvironment: machines.several,
  }),
}));

const space = (id: string, name: string, isDefault = false) => ({
  id: SpaceId.make(id),
  name,
  color: "#c8643c",
  icon: null,
  isDefault,
  createdAt: "2026-12-10T00:00:00.000Z",
  updatedAt: "2026-12-10T00:00:00.000Z",
});
vi.mock(import("~/state/spaces"), async (importOriginal) => ({
  ...(await importOriginal()),
  useSpaceView: () => {
    const spaces = [space("home", "Home", true), space("shop", "Pottery")];
    const list = { spaces: machines.spaces ? spaces : spaces.slice(0, 1), bots: [] };
    return spaceView(new Map([[HOME, shownSpaces(list, "This Mac")]]), {
      environmentId: HOME,
      spaceId: SpaceId.make("shop"),
    });
  },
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

vi.mock(import("../../ui/toast"), async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    toastManager: { ...original.toastManager, add: commands.toast },
  };
});

import { page, userEvent } from "vite-plus/test/browser";
import { useBotDraftStore } from "~/state/botDraft";
import { botEnvironment } from "~/state/bots";
import { SidebarProvider } from "../../ui/sidebar";
import { NewBot } from "./NewBot";

const composing = (role: string) => (
  <SidebarProvider>
    <NewBot role={role} color="#38a8f5" accessory="beret" />
  </SidebarProvider>
);
const openPage = async () => {
  await page.viewport(1440, 900);
  machines.several = false;
  machines.spaces = false;
  commands.create.mockReset().mockResolvedValue(AsyncResult.success({ id: "lola", name: "Lola" }));
  commands.setPicture.mockReset().mockResolvedValue(AsyncResult.success({ id: "lola" }));
  commands.createSkill.mockReset().mockResolvedValue(AsyncResult.success({ name: "skill" }));
  commands.toast.mockReset();
  return render(composing(""));
};
const input = () => commands.create.mock.calls[0]![0].input;

it("creates the bot on screen, with the skills picked for it", async () => {
  await using screen = await openPage();
  await expect.element(screen.getByText("It needs a name.")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Create the bot" })).toBeDisabled();
  await expect.element(screen.getByRole("textbox", { name: "Name" })).toHaveFocus();
  await screen.getByRole("textbox", { name: "Name" }).fill("Lola");
  await screen.getByRole("textbox", { name: "Role" }).fill("Firing and kiln");
  await screen.getByRole("radio", { name: "Pigtails" }).click();
  await screen.getByRole("radio", { name: "Lemon, already worn by Felix" }).click();
  await screen.getByRole("radio", { name: "Hard hat" }).click();
  // A skill of another bot's folder is that bot's.
  await expect.element(screen.getByRole("button", { name: "felix-only" })).not.toBeInTheDocument();
  await screen.getByRole("button", { name: "price-a-piece" }).click();
  await screen.getByRole("button", { name: "Create Lola" }).click();
  await vi.waitFor(() => expect(commands.create).toHaveBeenCalledTimes(1));
  expect(input()).toMatchObject({
    name: "Lola",
    role: "Firing and kiln",
    skills: ["price-a-piece"],
  });
  expect(input()).not.toHaveProperty("instructions");
  expect(botLookOf(input().picture)).toEqual({
    shape: "pigtails",
    color: "#f3cb3e",
    accessory: "hardhat",
  });
  expect(commands.createSkill).not.toHaveBeenCalled();
});

it("starts from the team lead without losing what was typed", async () => {
  await using screen = await openPage();
  await screen.getByRole("textbox", { name: "Name" }).fill("Lola");
  await screen.getByRole("button", { name: "Start from the team lead" }).click();
  await expect.element(screen.getByRole("textbox", { name: "Name" })).toHaveValue("Lola");
  await expect.element(screen.getByRole("textbox", { name: "Role" })).toHaveValue("Team lead");
  await expect.element(screen.getByRole("radio", { name: "Glasses" })).toBeChecked();
  await screen.getByRole("button", { name: "ask-owner", pressed: true }).click();
  await screen.getByRole("button", { name: "Create Lola" }).click();
  await vi.waitFor(() => expect(commands.createSkill).toHaveBeenCalledTimes(1));
  expect(input().instructions).toContain("You lead the team");
  // The machine already has this one: it is given, not written a second time.
  expect(input().skills).toEqual(["split-issue"]);
  expect(commands.createSkill.mock.calls[0]![0].input.name).toBe("assign-task");
});

it("gives the next bot nothing of the team lead the form started over from", async () => {
  await using screen = await openPage();
  await screen.getByRole("button", { name: "Start from the team lead" }).click();
  await screen.getByRole("button", { name: "price-a-piece" }).click();
  await expect
    .element(screen.getByText("It will also get the team lead's instructions."))
    .toBeVisible();
  await screen.rerender(composing("Potter"));
  await expect.element(screen.getByRole("textbox", { name: "Name" })).toHaveValue("");
  await expect
    .element(screen.getByText("It will also get the team lead's instructions."))
    .not.toBeInTheDocument();
  await screen.getByRole("textbox", { name: "Name" }).fill("Lola");
  await screen.getByRole("button", { name: "Create Lola" }).click();
  await vi.waitFor(() => expect(commands.create).toHaveBeenCalledTimes(1));
  expect(input()).toMatchObject({ name: "Lola", role: "Potter" });
  expect(input()).not.toHaveProperty("instructions");
  expect(input()).not.toHaveProperty("skills");
  expect(commands.createSkill).not.toHaveBeenCalled();
});

it("drops the team lead's instructions when the person thinks better of it", async () => {
  await using screen = await openPage();
  await screen.getByRole("radio", { name: "Flower" }).click();
  await screen.getByRole("button", { name: "Start from the team lead" }).click();
  // A part of the face that was chosen stays; the others become the lead's.
  await expect.element(screen.getByRole("radio", { name: "Flower" })).toBeChecked();
  await expect.element(screen.getByRole("radio", { name: "Glasses" })).toBeChecked();
  await screen.getByRole("textbox", { name: "Name" }).fill("Lola");
  await screen.getByRole("textbox", { name: "Role" }).fill("Firing and kiln");
  await screen.getByRole("button", { name: "Remove them" }).click();
  await expect
    .element(screen.getByRole("button", { name: "Start from the team lead" }))
    .toBeVisible();
  await screen.getByRole("button", { name: "Create Lola" }).click();
  await vi.waitFor(() => expect(commands.create).toHaveBeenCalledTimes(1));
  expect(input()).toMatchObject({ name: "Lola", role: "Firing and kiln" });
  expect(input()).not.toHaveProperty("instructions");
  expect(input()).not.toHaveProperty("skills");
  expect(commands.createSkill).not.toHaveBeenCalled();
});

it("asks where the bot lives only when there are several machines", async () => {
  {
    await using screen = await openPage();
    await expect.element(screen.getByRole("heading", { name: "New bot" })).toBeVisible();
    await expect.element(screen.getByText("Where it lives")).not.toBeInTheDocument();
  }
  await using screen = await openPage();
  machines.several = true;
  await screen.getByRole("textbox", { name: "Name" }).fill("Lola");
  await screen.getByRole("button", { name: "Machine", exact: false }).click();
  await page.getByRole("menuitemradio", { name: "Server" }).click();
  await screen.getByRole("button", { name: "Create Lola" }).click();
  await vi.waitFor(() => expect(commands.create).toHaveBeenCalledTimes(1));
  expect(commands.create.mock.calls[0]![0].environmentId).toBe(VPS);
});

it("is born in the open space, unless the person says otherwise", async () => {
  await using screen = await openPage();
  await screen.getByRole("textbox", { name: "Name" }).fill("Lola");
  machines.spaces = true;
  await screen.getByRole("textbox", { name: "Role" }).fill("Firing and kiln");
  await expect.element(screen.getByText("Lola will be in the space Pottery.")).toBeVisible();
  await screen.getByRole("button", { name: "Space", exact: false }).click();
  await page.getByRole("menuitemradio", { name: "Home" }).click();
  await expect.element(screen.getByText("Lola will be in the space Home.")).toBeVisible();
  await screen.getByRole("button", { name: "Create Lola" }).click();
  await vi.waitFor(() => expect(commands.create).toHaveBeenCalledTimes(1));
  expect(input().spaceId).toBe("home");
});

it("adds nothing when the page is left without creating", async () => {
  await using screen = await openPage();
  await screen.getByRole("textbox", { name: "Name" }).fill("Lola");
  expect(useBotDraftStore.getState().draft?.name).toBe("Lola");
  await screen.unmount();
  expect(useBotDraftStore.getState().draft).toBeNull();
  expect(commands.create).not.toHaveBeenCalled();
});

const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  ),
  (char) => char.charCodeAt(0),
);

it("draws another look at random without touching the name or the role", async () => {
  await using screen = await openPage();
  await screen.getByRole("textbox", { name: "Name" }).fill("Lola");
  const before = useBotDraftStore.getState().draft!;
  await screen.getByRole("button", { name: "Surprise me" }).click();
  const after = useBotDraftStore.getState().draft!;
  expect(after).toMatchObject({ name: "Lola" });
  for (const part of ["shape", "color", "accessory"] as const) {
    expect(after[part]).not.toBe(before[part]);
  }
  expect(screen.getByRole("status").element().textContent?.split(", ")).toHaveLength(3);
});

it("creates the bot, then gives it the imported photo", async () => {
  await using screen = await openPage();
  await screen.getByRole("textbox", { name: "Name" }).fill("Lola");
  const file = screen.container.querySelector<HTMLInputElement>('input[type="file"]')!;
  await userEvent.upload(file, new File([PNG], "lola.png", { type: "image/png" }));
  await expect.element(screen.getByRole("button", { name: "Remove the photo" })).toBeVisible();
  const src = screen.container.querySelector("form img")!.getAttribute("src");
  await expect.element(screen.getByRole("radio", { name: "Round" })).not.toBeChecked();
  await screen.getByRole("button", { name: "Create Lola" }).click();
  await vi.waitFor(() => expect(commands.setPicture.mock.calls.length).toBe(1));
  expect(commands.create).toHaveBeenCalledTimes(1);
  expect(commands.setPicture.mock.calls[0]![0]).toEqual({
    environmentId: HOME,
    input: { id: "lola", picture: { kind: "image", dataUrl: src } },
  });
});

it("drops the photo for a look, and refuses a file that is not a picture", async () => {
  await using screen = await openPage();
  await screen.getByRole("textbox", { name: "Name" }).fill("Lola");
  const file = screen.container.querySelector<HTMLInputElement>('input[type="file"]')!;
  await userEvent.upload(file, new File(["nope"], "lola.png", { type: "image/png" }));
  await expect
    .element(screen.getByRole("alert"))
    .toHaveTextContent("This file can't be read as a picture. Pick a PNG, JPEG or WebP image.");
  await userEvent.upload(
    file,
    new File([new Uint8Array(2 * 1024 * 1024 + 1)], "big.png", { type: "image/png" }),
  );
  await expect
    .element(screen.getByRole("alert"))
    .toHaveTextContent("The picture is larger than 2 MB.");
  await userEvent.upload(file, new File([PNG], "lola.png", { type: "image/png" }));
  await expect.element(screen.getByRole("button", { name: "Remove the photo" })).toBeVisible();
  await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
  await screen.getByRole("radio", { name: "Flower" }).click();
  await expect.element(screen.getByRole("button", { name: "Add a photo" })).toBeVisible();
  await screen.getByRole("button", { name: "Create Lola" }).click();
  await vi.waitFor(() => expect(commands.create.mock.calls.length).toBe(1));
  expect(commands.setPicture).not.toHaveBeenCalled();
});

it("says what is missing when the photo or a skill cannot be added, without a second bot", async () => {
  const failure = AsyncResult.failure(Cause.fail(new Error("Disk full")));
  await using screen = await openPage();
  await screen.getByRole("textbox", { name: "Name" }).fill("Lola");
  await screen.getByRole("button", { name: "Start from the team lead" }).click();
  commands.setPicture.mockResolvedValue(failure);
  commands.createSkill.mockResolvedValueOnce(failure);
  const file = screen.container.querySelector<HTMLInputElement>('input[type="file"]')!;
  await userEvent.upload(file, new File([PNG], "lola.png", { type: "image/png" }));
  await expect.element(screen.getByRole("button", { name: "Remove the photo" })).toBeVisible();
  await screen.getByRole("button", { name: "Create Lola" }).click();
  await vi.waitFor(() => expect(commands.createSkill.mock.calls.length).toBe(2));
  await vi.waitFor(() =>
    expect(commands.toast.mock.calls.map(([toast]) => toast.title)).toEqual([
      "Lola was created without its photo",
      "Lola was created without the skill assign-task",
    ]),
  );
  expect(commands.create).toHaveBeenCalledTimes(1);
  expect(commands.create.mock.calls[0]![0].input.instructions).toContain("You lead the team");
});

it("locks what is on screen while the bot is created, and creates one bot for two clicks", async () => {
  const answer = Promise.withResolvers<AsyncResult.AsyncResult<{ id: string }, Error>>();
  await using screen = await openPage();
  commands.create.mockReturnValue(answer.promise);
  await screen.getByRole("textbox", { name: "Name" }).fill("Lola");
  const button = screen.getByRole("button", { name: "Create Lola" });
  await button.dblClick();
  await expect.element(screen.getByRole("textbox", { name: "Name" })).toBeDisabled();
  await expect.element(screen.getByRole("radio", { name: "Drop" })).toBeDisabled();
  await expect.element(screen.getByRole("button", { name: "Surprise me" })).toBeDisabled();
  expect(commands.create).toHaveBeenCalledTimes(1);
  answer.resolve(AsyncResult.failure(Cause.fail(new Error("Disk full"))));
  await expect.element(screen.getByRole("alert")).toBeVisible();
  await expect.element(screen.getByRole("textbox", { name: "Name" })).toBeEnabled();
});
