import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import { thrownErrorMessage } from "@yunoo/client-runtime/errors";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import {
  BotSkillName,
  type EnvironmentId,
  type YUNOO_COLORS,
  type YunooAccessory,
} from "@yunoo/contracts";
import {
  type BotLook,
  botLookOf,
  botPictureOf,
  RANDOM_BOT_ACCESSORIES,
} from "@yunoo/shared/botLook";
import * as Schema from "effect/Schema";
import { T, useGT, useMessages } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { isElectron } from "~/env";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { botEnvironment, useBotCreation, useEnvironmentBots } from "~/state/bots";
import { type BotDraft, useBotDraftStore } from "~/state/botDraft";
import { useEnvironmentProviders } from "~/state/environments";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SidebarInset } from "../ui/sidebar";
import { toastManager } from "../ui/toast";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "../WorkspacePageContainer";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { hasBotProviderReady } from "./botAddress.logic";
import { useAccessoryNames } from "./accessoryNames";
import { StillBotAvatar } from "./BotAvatar";
import { BotAccessoryChoice, BotColorChoice, BotShapeChoice } from "./BotLookChoices";
import { BOT_PHOTO_TYPES, readBotPhoto } from "./botPhoto";
import { BOUILLE_STATES, type BouilleState } from "./Bouille";
import { DraftFace } from "./DraftFace";
import { useColorNames, useShapeNames } from "./lookNames";
import { randomBotLook } from "./randomBotLook";
import { TEAM_LEAD_TEMPLATE } from "./teamLeadTemplate";

const decodeSkillName = Schema.decodeSync(BotSkillName);

export function NewBotPage(props: {
  role: string;
  color: (typeof YUNOO_COLORS)[number];
  /** The accessory of the template the page opens on; without one, it is drawn at random. */
  accessory?: YunooAccessory | undefined;
  template?: "team-lead" | undefined;
  /** The environment the page opens on, when the caller knows it. */
  environmentId?: EnvironmentId | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const router = useRouter();
  const { entries, loaded } = useEnvironmentBots();
  const create = useAtomCommand(botEnvironment.create, { reportFailure: false });
  const setPicture = useAtomCommand(botEnvironment.setPicture, { reportFailure: false });
  const createSkill = useAtomCommand(botEnvironment.createSkill, { reportFailure: false });
  const template = props.template === undefined ? null : TEAM_LEAD_TEMPLATE;
  // Drawn once, when the page opens, so the preview shows the accessory the bot is created with.
  const [drawn] = useState(
    () => RANDOM_BOT_ACCESSORIES[Math.floor(Math.random() * RANDOM_BOT_ACCESSORIES.length)]!,
  );
  const accessory = props.accessory ?? template?.accessory ?? drawn;
  const stored = useBotDraftStore((state) => state.draft);
  const setDraft = useBotDraftStore((state) => state.set);
  const draft: BotDraft = stored ?? {
    name: template?.name ?? "",
    role: props.role,
    shape: "round",
    color: props.color,
    accessory,
    photo: null,
    environmentId: props.environmentId ?? null,
  };
  const { options, environmentId, environmentLabel, showChoice, showEnvironment } = useBotCreation(
    draft.environmentId,
  );
  const providers = useEnvironmentProviders();
  const environmentProviders = environmentId === null ? undefined : providers.get(environmentId);
  const [error, setError] = useState<string | null>(null);
  const [mood, setMood] = useState<BouilleState>("idle");
  const [announcement, setAnnouncement] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  // Goes up when another face is chosen or the page closes: a photo still being read is then dropped.
  const faceChoice = useRef(0);
  const [creating, setCreating] = useState(false);
  // Two clicks can arrive before the render that `creating` causes.
  const running = useRef(false);

  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the sidebar's draft row lives only while this page is open
  useEffect(() => {
    setDraft({
      name: props.template === undefined ? "" : TEAM_LEAD_TEMPLATE.name,
      role: props.role,
      shape: "round",
      color: props.color,
      accessory,
      photo: null,
      environmentId: props.environmentId ?? null,
    });
    return () => {
      faceChoice.current += 1;
      setDraft(null);
    };
  }, [props.role, props.color, accessory, props.template, props.environmentId, setDraft]);

  const name = draft.name.trim();
  // What is on screen while the bot is being created is what it is created with.
  const disabled = environmentId === null || creating;
  const accessoryNames = useAccessoryNames();
  const shapeNames = useShapeNames();
  const colorNames = useColorNames();
  const moodNames: Record<BouilleState, string> = {
    idle: gt({ context: "mood of a bot" })`Idle`,
    working: gt({ context: "mood of a bot" })`Working`,
    waiting: gt({ context: "mood of a bot" })`Waiting`,
    done: gt({ context: "mood of a bot" })`Done`,
    error: gt({ context: "mood of a bot" })`Error`,
  };
  const team = entries.flatMap((entry) =>
    entry.environmentId === environmentId ? [entry.bot] : [],
  );

  const change = (part: Partial<BotDraft>) =>
    setDraft({ ...(useBotDraftStore.getState().draft ?? draft), ...part });

  /** A look replaces the photo, as it does in the bot's settings. */
  const wear = (look: Partial<BotLook>) => {
    faceChoice.current += 1;
    setError(null);
    change({ ...look, photo: null });
  };

  const shuffle = () => {
    const look = randomBotLook(
      draft,
      team.flatMap(({ picture }) => (picture.kind === "yunoo" ? [botLookOf(picture).color] : [])),
    );
    wear(look);
    setAnnouncement(
      [shapeNames[look.shape], colorNames[look.color], accessoryNames[look.accessory]].join(", "),
    );
  };

  const importPhoto = async (file: File | undefined) => {
    if (file === undefined) return;
    faceChoice.current += 1;
    const choice = faceChoice.current;
    setError(null);
    const photo = await readBotPhoto(file);
    if (choice !== faceChoice.current) return;
    if (photo.kind === "too-large") setError(gt`The picture is larger than 2 MB.`);
    else if (photo.kind === "unreadable")
      setError(gt`This file can't be read as a picture. Pick a PNG, JPEG or WebP image.`);
    else {
      change({ photo: photo.dataUrl });
      setAnnouncement(gt`Photo imported`);
    }
  };

  const submit = async () => {
    if (environmentId === null || running.current) return;
    running.current = true;
    // A photo still being read is not on screen: the bot is created without it.
    faceChoice.current += 1;
    setCreating(true);
    setError(null);
    const result = await create({
      environmentId,
      input: {
        name: name === "" ? gt`New bot` : name,
        role: draft.role.trim(),
        picture: botPictureOf(draft),
        ...(template === null ? {} : { instructions: template.instructions }),
      },
    });
    if (result._tag !== "Success") {
      running.current = false;
      setCreating(false);
      setError(thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`Could not create.`);
      return;
    }
    // The bot exists now: what cannot be added to it is said on its page, never by creating it again.
    const bot = result.value;
    if (draft.photo !== null) {
      const added = await setPicture({
        environmentId,
        input: { id: bot.id, picture: { kind: "image", dataUrl: draft.photo } },
      });
      if (added._tag !== "Success") {
        toastManager.add({
          type: "error",
          title: gt`${{ bot: bot.name }} was created without its photo`,
          description: thrownErrorMessage(squashAtomCommandFailure(added), m) ?? gt`unknown error`,
        });
      }
    }
    for (const skill of template?.skills ?? []) {
      const added = await createSkill({
        environmentId,
        input: {
          id: bot.id,
          name: decodeSkillName(skill.name),
          description: skill.description,
        },
      });
      if (added._tag !== "Success") {
        toastManager.add({
          type: "error",
          title: gt`${{ bot: bot.name }} was created without the skill ${{ skill: skill.name }}`,
          description: thrownErrorMessage(squashAtomCommandFailure(added), m) ?? gt`unknown error`,
        });
      }
    }
    await navigate({
      to: "/bots/$environmentId/$botId/profile",
      params: { environmentId, botId: bot.id },
    });
  };

  return (
    <SidebarInset
      {...workspaceAreaProps("bots", 1)}
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron} className="relative bg-background">
          <WorkspaceBreadcrumb ariaLabel={gt`Bots breadcrumb`}>
            <WorkspaceBreadcrumbItem>
              <Link to="/bots" className="hover:text-foreground">
                <T>Bots</T>
              </Link>
            </WorkspaceBreadcrumbItem>
            <li aria-hidden="true" className="text-icon-muted">
              /
            </li>
            <WorkspaceBreadcrumbItem current>
              <T>New bot</T>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
        </WorkspacePageHeader>
        <div className="topbar-scroll-fade scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto">
          {loaded ? (
            <WorkspacePageContainer width="wide">
              <div className="flex flex-col gap-1">
                <h1 className="text-2xl font-semibold">
                  {entries.length === 0 ? gt`Your first bot` : gt`New bot`}
                </h1>
                <p className="text-sm text-muted-foreground">
                  <T>Give it a name and a role, then pick its face.</T>
                </p>
              </div>
              <form
                className="@container overflow-hidden rounded-2xl border bg-card"
                onSubmit={(event) => {
                  event.preventDefault();
                  void submit();
                }}
              >
                <div className="grid @3xl:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
                  <div className="flex min-w-0 flex-col items-center gap-4 border-b bg-background px-4 py-6 @3xl:border-e @3xl:border-b-0">
                    <DraftFace draft={draft} state={mood} size={176} />
                    <div className="flex w-full max-w-xs flex-col gap-3">
                      <input
                        aria-label={gt`Its name`}
                        placeholder={gt`Its name`}
                        value={draft.name}
                        maxLength={64}
                        autoFocus
                        autoComplete="off"
                        disabled={disabled}
                        onChange={(event) => change({ name: event.target.value })}
                        className="w-full rounded-lg border border-transparent bg-transparent px-2 py-1 text-center text-2xl font-semibold outline-none placeholder:text-placeholder placeholder-shown:border-input hover:border-input focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/24 disabled:opacity-64"
                      />
                      <div className="flex flex-col gap-1.5">
                        <Label htmlFor="new-bot-role">
                          <T>Its role</T>
                        </Label>
                        <Input
                          id="new-bot-role"
                          value={draft.role}
                          maxLength={120}
                          autoComplete="off"
                          placeholder={gt`For example: SEO expert`}
                          disabled={disabled}
                          onChange={(event) => change({ role: event.target.value })}
                        />
                      </div>
                      {showEnvironment ? (
                        <div className="flex flex-col gap-1.5">
                          {showChoice ? (
                            <>
                              <Label htmlFor="new-bot-environment">
                                <T>Environment</T>
                              </Label>
                              <Select
                                value={environmentId}
                                disabled={creating}
                                onValueChange={(id) => {
                                  const next = options.find(
                                    (option) => option.environmentId === id,
                                  );
                                  if (next !== undefined)
                                    change({ environmentId: next.environmentId });
                                }}
                              >
                                <SelectTrigger id="new-bot-environment" size="sm">
                                  <SelectValue>{environmentLabel}</SelectValue>
                                </SelectTrigger>
                                <SelectPopup>
                                  {options.map((option) => (
                                    <SelectItem
                                      key={option.environmentId}
                                      value={option.environmentId}
                                      label={option.label}
                                      disabled={!option.canCreate}
                                    >
                                      <span className="block truncate">{option.label}</span>
                                      {option.canCreate ? null : (
                                        <span className="block text-xs text-muted-foreground">
                                          {gt`You can't create bots on ${{ environment: option.label }}.`}
                                        </span>
                                      )}
                                    </SelectItem>
                                  ))}
                                </SelectPopup>
                              </Select>
                            </>
                          ) : null}
                          <p className="text-xs text-muted-foreground">
                            {gt`Its folder, tasks and mail live on ${{ environment: environmentLabel ?? "" }}.`}
                          </p>
                          {environmentProviders !== undefined &&
                          !hasBotProviderReady(environmentProviders) ? (
                            <p role="status" className="text-xs text-warning-foreground">
                              {gt`Claude, Codex and OhMyPi aren't set up on ${{ environment: environmentLabel ?? "" }}. ${{ bot: name === "" ? gt`This bot` : name }} won't be able to take tasks until one is.`}
                            </p>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                    <ToggleGroup
                      aria-label={gt`See its moods`}
                      value={[mood]}
                      onValueChange={(next) => {
                        const picked = BOUILLE_STATES.find((state) => state === next[0]);
                        if (picked !== undefined) setMood(picked);
                      }}
                      className="max-w-full flex-wrap justify-center"
                    >
                      {BOUILLE_STATES.map((state) => (
                        <ToggleGroupItem key={state} value={state}>
                          {moodNames[state]}
                        </ToggleGroupItem>
                      ))}
                    </ToggleGroup>
                    {team.length === 0 ? null : (
                      <div className="flex flex-col items-center gap-2">
                        <h2 id="new-bot-team" className="text-xs text-muted-foreground">
                          <T>Next to your team</T>
                        </h2>
                        <ul
                          aria-labelledby="new-bot-team"
                          className="flex flex-wrap items-center justify-center gap-2"
                        >
                          {team.map((bot) => (
                            <li key={bot.id} className="flex">
                              <Tooltip>
                                <TooltipTrigger render={<span className="flex" />}>
                                  <StillBotAvatar
                                    environmentId={environmentId}
                                    bot={bot}
                                    size={24}
                                  />
                                  <span className="sr-only">{bot.name}</span>
                                </TooltipTrigger>
                                <TooltipPopup>{bot.name}</TooltipPopup>
                              </Tooltip>
                            </li>
                          ))}
                          <li
                            data-testid="new-bot-in-team"
                            className="flex rounded-lg p-1 ring-2 ring-primary"
                          >
                            <DraftFace still draft={draft} size={24} />
                            <span className="sr-only">{name === "" ? gt`New bot` : name}</span>
                          </li>
                        </ul>
                      </div>
                    )}
                  </div>
                  <div className="@container flex min-w-0 flex-col gap-6 px-4 py-5 @3xl:px-5">
                    <BotShapeChoice
                      look={draft}
                      worn={draft.photo === null}
                      disabled={disabled}
                      onChange={(shape) => wear({ shape })}
                    />
                    <BotColorChoice
                      look={draft}
                      worn={draft.photo === null}
                      disabled={disabled}
                      team={team}
                      onChange={(color) => wear({ color })}
                    />
                    <BotAccessoryChoice
                      look={draft}
                      worn={draft.photo === null}
                      disabled={disabled}
                      onChange={(accessory) => wear({ accessory })}
                    />
                  </div>
                </div>
                <div className="flex flex-col gap-3 border-t px-4 py-3 @3xl:px-5">
                  {error === null ? null : (
                    <p role="alert" className="text-sm text-destructive-foreground">
                      {error}
                    </p>
                  )}
                  <p role="status" className="sr-only">
                    {announcement}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button type="button" variant="outline" disabled={disabled} onClick={shuffle}>
                      <T>Surprise me</T>
                    </Button>
                    {draft.photo === null ? (
                      <Button
                        type="button"
                        variant="outline"
                        disabled={disabled}
                        onClick={() => fileInput.current?.click()}
                      >
                        <T>Import a photo</T>
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        variant="outline"
                        disabled={disabled}
                        onClick={() => wear({})}
                      >
                        <T>Remove the photo</T>
                      </Button>
                    )}
                    <input
                      ref={fileInput}
                      type="file"
                      accept={BOT_PHOTO_TYPES.join(",")}
                      hidden
                      onChange={(event) => {
                        void importPhoto(event.target.files?.[0]);
                        event.target.value = "";
                      }}
                    />
                    <div className="ms-auto flex min-w-0 items-center gap-2">
                      <Button
                        type="button"
                        variant="ghost"
                        disabled={creating}
                        onClick={() =>
                          router.history.canGoBack()
                            ? router.history.back()
                            : void navigate({ to: "/bots" })
                        }
                      >
                        <T>Cancel</T>
                      </Button>
                      <Button
                        type="submit"
                        className="min-w-0 shrink"
                        disabled={environmentId === null}
                        aria-disabled={creating}
                      >
                        <span className="truncate">
                          {name === "" ? gt`Create the bot` : gt`Create ${{ name }}`}
                        </span>
                      </Button>
                    </div>
                  </div>
                </div>
              </form>
            </WorkspacePageContainer>
          ) : null}
        </div>
      </div>
    </SidebarInset>
  );
}
