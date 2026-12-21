import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import { thrownErrorMessage } from "@yunoo/client-runtime/errors";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import {
  BotSkillName,
  type EnvironmentId,
  YUNOO_COLORS,
  type YunooAccessory,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { matchAccessory } from "@yunoo/shared/botAccessory";
import { T, useGT, useMessages } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { isElectron } from "~/env";
import { cn } from "~/lib/utils";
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
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "../WorkspacePageContainer";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { hasBotProviderReady } from "./botAddress.logic";
import { Bouille } from "./Bouille";
import { TEAM_LEAD_TEMPLATE } from "./teamLeadTemplate";

const decodeSkillName = Schema.decodeSync(BotSkillName);
const ACCESSORIES = ["headphones", "glasses", "hardhat", "beret"] as const;

export function NewBotPage(props: {
  role: string;
  color: (typeof YUNOO_COLORS)[number];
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
  const createSkill = useAtomCommand(botEnvironment.createSkill, { reportFailure: false });
  const template = props.template === undefined ? null : TEAM_LEAD_TEMPLATE;
  const stored = useBotDraftStore((state) => state.draft);
  const setDraft = useBotDraftStore((state) => state.set);
  const draft: BotDraft = stored ?? {
    name: template?.name ?? "",
    role: props.role,
    color: props.color,
    accessory: template?.accessory ?? null,
    environmentId: props.environmentId ?? null,
  };
  const { options, environmentId, environmentLabel, showChoice, showEnvironment } = useBotCreation(
    draft.environmentId,
  );
  const providers = useEnvironmentProviders();
  const environmentProviders = environmentId === null ? undefined : providers.get(environmentId);
  const [error, setError] = useState<string | null>(null);
  // Two clicks can arrive before the render that disables the button.
  const running = useRef(false);

  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- the sidebar's draft row lives only while this page is open
  useEffect(() => {
    setDraft({
      name: props.template === undefined ? "" : TEAM_LEAD_TEMPLATE.name,
      role: props.role,
      color: props.color,
      accessory: props.template === undefined ? null : TEAM_LEAD_TEMPLATE.accessory,
      environmentId: props.environmentId ?? null,
    });
    return () => setDraft(null);
  }, [props.role, props.color, props.template, props.environmentId, setDraft]);

  const suggested = matchAccessory(draft.role);
  const accessory: YunooAccessory = draft.accessory ?? suggested ?? "glasses";
  const name = draft.name.trim();
  const disabled = environmentId === null;
  const names = {
    headphones: gt`Headphones`,
    glasses: gt`Glasses`,
    hardhat: gt`Hard hat`,
    beret: gt`Beret`,
    magnifier: gt`Magnifier`,
  } as const;

  const submit = async () => {
    if (environmentId === null || running.current) return;
    running.current = true;
    const result = await create({
      environmentId,
      input: {
        name: name === "" ? gt`New bot` : name,
        role: draft.role.trim(),
        picture: { kind: "yunoo", color: draft.color, accessory },
        ...(template === null ? {} : { instructions: template.instructions }),
      },
    });
    if (result._tag === "Success") {
      for (const skill of template?.skills ?? []) {
        const added = await createSkill({
          environmentId,
          input: {
            id: result.value.id,
            name: decodeSkillName(skill.name),
            description: skill.description,
          },
        });
        if (added._tag !== "Success") {
          // The bot exists now: running stays set so a second click cannot create a copy.
          const reason =
            thrownErrorMessage(squashAtomCommandFailure(added), m) ?? gt`unknown error`;
          setError(
            gt`The bot was created but the skill ${{ skill: skill.name }} could not be added: ${{ reason }}. Open the bot to add it.`,
          );
          return;
        }
      }
      await navigate({
        to: "/bots/$environmentId/$botId/profile",
        params: { environmentId, botId: result.value.id },
      });
      return;
    }
    running.current = false;
    setError(thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`Could not create.`);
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
            <WorkspacePageContainer
              width="wide"
              className="grid items-start gap-8 md:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]"
            >
              <form
                className="flex flex-col gap-5"
                onSubmit={(event) => {
                  event.preventDefault();
                  void submit();
                }}
              >
                <div className="flex flex-col gap-1">
                  <h1 className="text-2xl font-semibold">
                    {entries.length === 0 ? gt`Your first bot` : gt`New bot`}
                  </h1>
                  <p className="text-sm text-muted-foreground">
                    <T>A name and a role. Yunoo suggests the character, you can change it.</T>
                  </p>
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="new-bot-name">
                    <T>Name</T>
                  </Label>
                  <Input
                    id="new-bot-name"
                    value={draft.name}
                    maxLength={64}
                    autoFocus
                    disabled={disabled}
                    onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="new-bot-role">
                    <T>Role</T>
                  </Label>
                  <Input
                    id="new-bot-role"
                    value={draft.role}
                    maxLength={120}
                    disabled={disabled}
                    onChange={(event) => setDraft({ ...draft, role: event.target.value })}
                  />
                  <p className="min-h-4 text-xs text-muted-foreground" data-testid="new-bot-hint">
                    {draft.role.trim() === ""
                      ? null
                      : suggested === undefined
                        ? gt`No accessory suggested: pick one.`
                        : gt`${{ accessory: names[suggested] }} suggested from the role.`}
                  </p>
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
                          onValueChange={(id) => {
                            const next = options.find((option) => option.environmentId === id);
                            if (next !== undefined)
                              setDraft({ ...draft, environmentId: next.environmentId });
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
                <div className="flex flex-col gap-1.5">
                  <span id="new-bot-color" className="text-sm font-medium">
                    <T>Color</T>
                  </span>
                  <div role="radiogroup" aria-labelledby="new-bot-color" className="flex gap-2">
                    {YUNOO_COLORS.map((color) => (
                      <button
                        key={color}
                        type="button"
                        role="radio"
                        aria-checked={draft.color === color}
                        aria-label={color}
                        disabled={disabled}
                        style={{ backgroundColor: color }}
                        className={cn(
                          "size-5 cursor-pointer rounded-full outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70 disabled:opacity-50",
                          draft.color === color &&
                            "ring-2 ring-foreground ring-offset-2 ring-offset-background",
                        )}
                        onClick={() => setDraft({ ...draft, color })}
                      />
                    ))}
                  </div>
                </div>
                <div className="flex flex-col gap-1.5">
                  <span id="new-bot-accessory" className="text-sm font-medium">
                    <T>Accessory</T>
                  </span>
                  <div
                    role="radiogroup"
                    aria-labelledby="new-bot-accessory"
                    className="flex flex-wrap gap-1.5"
                  >
                    {ACCESSORIES.map((value) => (
                      <Button
                        key={value}
                        type="button"
                        role="radio"
                        aria-checked={accessory === value}
                        size="xs"
                        variant={accessory === value ? "default" : "outline"}
                        disabled={disabled}
                        onClick={() => setDraft({ ...draft, accessory: value })}
                      >
                        {names[value]}
                      </Button>
                    ))}
                  </div>
                </div>
                {error === null ? null : (
                  <p role="alert" className="text-sm text-destructive-foreground">
                    {error}
                  </p>
                )}
                <div className="flex gap-2">
                  <Button type="submit" disabled={disabled}>
                    {name === "" ? gt`Create the bot` : gt`Create ${{ name }}`}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() =>
                      router.history.canGoBack()
                        ? router.history.back()
                        : void navigate({ to: "/bots" })
                    }
                  >
                    <T>Cancel</T>
                  </Button>
                </div>
              </form>
              <div className="flex flex-col items-center gap-1 rounded-2xl border bg-card px-6 py-10">
                <Bouille color={draft.color} accessory={accessory} state="idle" size={150} />
                <span className="mt-3 max-w-full truncate text-lg font-semibold">
                  {name === "" ? gt`New bot` : name}
                </span>
                <span className="min-h-5 max-w-full truncate text-sm text-muted-foreground">
                  {draft.role.trim()}
                </span>
              </div>
            </WorkspacePageContainer>
          ) : null}
        </div>
      </div>
    </SidebarInset>
  );
}
