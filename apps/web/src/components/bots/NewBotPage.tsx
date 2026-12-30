import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import { thrownErrorMessage } from "@yunoo/client-runtime/errors";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import {
  BotSkillName,
  type EnvironmentId,
  type SpaceId,
  type YUNOO_COLORS,
  type YunooAccessory,
} from "@yunoo/contracts";
import { botPictureOf, RANDOM_BOT_ACCESSORIES } from "@yunoo/shared/botLook";
import * as Schema from "effect/Schema";
import { T, useGT, useMessages } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { isElectron } from "~/env";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { botEnvironment, useBotCreation, useEnvironmentBots } from "~/state/bots";
import { type BotDraft, useBotDraftStore } from "~/state/botDraft";
import { useEnvironmentProviders } from "~/state/environments";
import { useSpaceView } from "~/state/spaces";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SidebarInset } from "../ui/sidebar";
import { toastManager } from "../ui/toast";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "../WorkspacePageContainer";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { hasBotProviderReady } from "./botAddress.logic";
import { BotLookChoices } from "./BotLookChoices";
import type { BouilleState } from "./Bouille";
import { DraftFace } from "./DraftFace";
import { FaceActions, FaceBesideTeam, FaceMoods } from "./FaceComposer";
import { TEAM_LEAD_TEMPLATE } from "./teamLeadTemplate";
import { useFaceChoice } from "./useFaceChoice";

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
  // It is born in the open space. Under "All", or on another server, the person says where.
  const { open: openSpace, servers: spaceServers } = useSpaceView();
  const spaces = environmentId === null ? undefined : spaceServers.get(environmentId);
  const [chosenSpace, setChosenSpace] = useState<SpaceId | null>(null);
  const severalSpaces = spaces !== undefined && spaces.spaces.length > 1;
  const bornInOpenSpace =
    openSpace !== null && openSpace.parts.some((part) => part === environmentId);
  const space = !severalSpaces
    ? undefined
    : bornInOpenSpace
      ? openSpace
      : (spaces.spaces.find((entry) => entry.id === chosenSpace) ??
        spaces.spaces.find((entry) => entry.id === spaces.defaultId));
  const providers = useEnvironmentProviders();
  const environmentProviders = environmentId === null ? undefined : providers.get(environmentId);
  const [mood, setMood] = useState<BouilleState>("idle");
  const [creating, setCreating] = useState(false);
  // Two clicks can arrive before the render that `creating` causes.
  const running = useRef(false);

  const team = entries.flatMap((entry) =>
    entry.environmentId === environmentId ? [entry.bot] : [],
  );
  const change = (part: Partial<BotDraft>) =>
    setDraft({ ...(useBotDraftStore.getState().draft ?? draft), ...part });
  const choice = useFaceChoice({ look: draft, team, onChange: change });
  const { dropReading, setError } = choice;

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
      dropReading();
      setDraft(null);
    };
  }, [
    props.role,
    props.color,
    accessory,
    props.template,
    props.environmentId,
    setDraft,
    dropReading,
  ]);

  const name = draft.name.trim();
  // What is on screen while the bot is being created is what it is created with.
  const disabled = environmentId === null || creating;

  const submit = async () => {
    if (environmentId === null || running.current) return;
    running.current = true;
    // A photo still being read is not on screen: the bot is created without it.
    dropReading();
    setCreating(true);
    setError(null);
    const result = await create({
      environmentId,
      input: {
        name: name === "" ? gt`New bot` : name,
        role: draft.role.trim(),
        picture: botPictureOf(draft),
        ...(space === undefined ? {} : { spaceId: space.id }),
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
                      {space === undefined || bornInOpenSpace ? null : (
                        <div className="flex flex-col gap-1.5">
                          <Label htmlFor="new-bot-space">{gt`Space`}</Label>
                          <Select
                            value={space.id}
                            disabled={creating}
                            onValueChange={(id) => setChosenSpace(id)}
                          >
                            <SelectTrigger id="new-bot-space" size="sm">
                              <SelectValue>{space.name}</SelectValue>
                            </SelectTrigger>
                            <SelectPopup>
                              {spaces?.spaces.map((entry) => (
                                <SelectItem key={entry.id} value={entry.id}>
                                  {entry.name}
                                </SelectItem>
                              ))}
                            </SelectPopup>
                          </Select>
                        </div>
                      )}
                    </div>
                    <FaceMoods mood={mood} onChange={setMood} />
                    <FaceBesideTeam
                      environmentId={environmentId}
                      team={team}
                      name={name === "" ? gt`New bot` : name}
                      face={<DraftFace still draft={draft} size={24} />}
                    />
                  </div>
                  <BotLookChoices
                    look={draft}
                    worn={draft.photo === null}
                    disabled={disabled}
                    team={team}
                    onChange={choice.wear}
                  />
                </div>
                <FaceActions choice={choice} hasPhoto={draft.photo !== null} disabled={disabled}>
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
                </FaceActions>
              </form>
            </WorkspacePageContainer>
          ) : null}
        </div>
      </div>
    </SidebarInset>
  );
}
