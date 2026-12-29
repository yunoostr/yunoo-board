import type { Bot, BotId, EnvironmentId } from "@yunoo/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";

const update = vi.hoisted(() => vi.fn());
const MAC = "mac" as EnvironmentId;
const VPS = "vps" as EnvironmentId;
const bot = {
  id: "arthur" as BotId,
  name: "Arthur",
  role: "",
  picture: { kind: "yunoo", color: "#38a8f5", accessory: "glasses" },
  projects: [],
  model: null,
  effort: null,
  permissions: "full-access",
  skills: [],
  mergesAlone: false,
  createdAt: "2026-12-10T00:00:00.000Z",
  updatedAt: "2026-12-10T00:00:00.000Z",
} satisfies Bot;

const allowed = Atom.make(true);

vi.mock(import("~/state/bots"), async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    botEnvironment: {
      ...original.botEnvironment,
      setPicture: { ...original.botEnvironment.setPicture, permissionAtom: () => allowed },
    },
    useEnvironmentBots: () => ({
      entries: [
        { environmentId: MAC, bot },
        { environmentId: VPS, bot },
      ],
      loaded: true,
      answered: [MAC, VPS],
    }),
    useBotDetails: () =>
      ({ data: { instructions: "", folder: "/home/me/.yunoo/bots/arthur" }, error: null }) as never,
    useBotSkills: () => ({ data: null, error: null }) as never,
    useSkillLibrary: () => ({ data: null, error: null }) as never,
  };
});

vi.mock(import("~/state/primaryEnvironment"), async (importOriginal) => ({
  ...(await importOriginal()),
  localEnvironmentIdAtom: Atom.make("mac" as EnvironmentId),
}));

vi.mock(import("~/state/environments"), async (importOriginal) => ({
  ...(await importOriginal()),
  useEnvironment: (environmentId: EnvironmentId | null) =>
    ({ environmentId, label: environmentId === VPS ? "VPS" : "This Mac" }) as never,
}));

vi.mock(import("~/state/use-atom-command"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAtomCommand: () => update as never,
}));

import { BotSettingsPanel } from "./BotSettingsPanel";

it("says the memory folder of a remote bot is on its machine", async () => {
  await using screen = await render(<BotSettingsPanel environmentId={VPS} botId="arthur" />);
  await expect
    .element(
      screen.getByText(
        "/home/me/.yunoo/bots/arthur/memory on VPS holds one file per topic and date. MEMORY.md links each file.",
      ),
    )
    .toBeInTheDocument();
});

it("says the trash of a remote bot is on its machine", async () => {
  await using screen = await render(<BotSettingsPanel environmentId={VPS} botId="arthur" />);
  await screen.getByRole("button", { name: "Delete bot" }).click();
  await expect
    .element(
      screen.getByText("Their folder moves to the trash in /home/me/.yunoo/bots/.trash on VPS."),
    )
    .toBeInTheDocument();
});

it("keeps the memory folder and the trash plain for the bot of this machine", async () => {
  await using screen = await render(<BotSettingsPanel environmentId={MAC} botId="arthur" />);
  await expect
    .element(
      screen.getByText(
        "/home/me/.yunoo/bots/arthur/memory holds one file per topic and date. MEMORY.md links each file.",
      ),
    )
    .toBeInTheDocument();
  await screen.getByRole("button", { name: "Delete bot" }).click();
  await expect
    .element(screen.getByText("Their folder moves to the trash in /home/me/.yunoo/bots/.trash."))
    .toBeInTheDocument();
});

it("sets how many threads the bot works on at once, from 1 to 20", async () => {
  update.mockReset().mockResolvedValue(AsyncResult.success(bot));
  await using screen = await render(<BotSettingsPanel environmentId={MAC} botId="arthur" />);
  const field = screen.getByRole("textbox", { name: "Threads at once" });
  await expect.element(field).toHaveValue("3");
  await field.fill("50");
  await userEvent.keyboard("{Enter}");
  await expect.element(field).toHaveValue("20");
  expect(update.mock.calls).toEqual([
    [{ environmentId: MAC, input: { id: bot.id, threadsAtOnce: 20 } }],
  ]);
});

it("changes the look of a bot from its settings", async () => {
  update.mockReset().mockResolvedValue(AsyncResult.success(bot));
  await using screen = await render(<BotSettingsPanel environmentId={MAC} botId="arthur" />);
  await screen.getByRole("button", { name: "Edit" }).click();
  await screen.getByRole("radio", { name: "Cap" }).click();
  await screen.getByRole("button", { name: "Save" }).click();
  await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
  expect(update.mock.calls).toEqual([
    [
      {
        environmentId: MAC,
        input: {
          id: bot.id,
          picture: {
            kind: "yunoo",
            color: "#38a8f5",
            accessory: "hardhat",
            look: { accessory: "cap" },
          },
        },
      },
    ],
  ]);
});
