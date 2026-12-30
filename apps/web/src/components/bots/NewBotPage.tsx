import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { isElectron } from "~/env";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SidebarInset } from "../ui/sidebar";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "../WorkspacePageContainer";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { BotLookChoices } from "./BotLookChoices";
import type { BouilleState } from "./Bouille";
import { DraftFace } from "./DraftFace";
import { FaceActions, FaceBesideTeam, FaceMoods } from "./FaceComposer";
import { type NewBotProps, useNewBot } from "./useNewBot";

export function NewBotPage(props: NewBotProps) {
  const gt = useGT();
  const navigate = useNavigate();
  const router = useRouter();
  const {
    team,
    isFirst,
    loaded,
    draft,
    name,
    change,
    choice,
    template,
    options,
    environmentId,
    environmentLabel,
    showChoice,
    showEnvironment,
    lacksProvider,
    creating,
    disabled,
    submit,
  } = useNewBot(props);
  const [mood, setMood] = useState<BouilleState>("idle");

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
                  {isFirst ? gt`Your first bot` : gt`New bot`}
                </h1>
                <p className="text-sm text-muted-foreground">
                  <T>Give it a name and a role, then pick its face.</T>
                </p>
              </div>
              <form
                className="@container overflow-hidden rounded-2xl border bg-card"
                onSubmit={(event) => {
                  event.preventDefault();
                  void submit({ give: [], write: template?.skills ?? [] });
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
                          {lacksProvider ? (
                            <p role="status" className="text-xs text-warning-foreground">
                              {gt`Claude, Codex and OhMyPi aren't set up on ${{ environment: environmentLabel ?? "" }}. ${{ bot: name === "" ? gt`This bot` : name }} won't be able to take tasks until one is.`}
                            </p>
                          ) : null}
                        </div>
                      ) : null}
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
