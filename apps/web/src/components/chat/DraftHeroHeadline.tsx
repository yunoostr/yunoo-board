import type { DraftId } from "~/composerDraftStore";
import { useComposerDraftStore } from "~/composerDraftStore";
import type { EnvironmentId, ScopedProjectRef } from "@yunoo/contracts";
import { T, useGT, Var } from "gt-react";
import { ListTreeIcon } from "lucide-react";
import { useAtomValue } from "@effect/atom-react";

import { shortcutLabelForCommand } from "~/keybindings";
import { primaryServerKeybindingsAtom } from "~/state/server";
import { useEnvironments } from "~/state/environments";
import { isTriagePrompt } from "@yunoo/shared/triagePrompt";
import { ComboboxTrigger } from "../ui/combobox";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { InlineButton } from "../ui/button";
import { DraftProjectName } from "./DraftProjectName";
import { DraftProjectCombobox, useDraftProject } from "./DraftProjectPicker";
import { DraftHeroProjectHeading } from "./DraftHeroProjectHeading";
import { TriageDraftHero } from "./TriageDraftHero";

/** Whether the draft holds a triage prompt; a boolean, so typing does not re-render the hero. */
export function useIsTriageDraft(draftId: DraftId | null): boolean {
  return useComposerDraftStore((store) =>
    draftId ? isTriagePrompt(store.getComposerDraft(draftId)?.prompt ?? "") : false,
  );
}

/** The thread group the draft joins when it is sent. */
export function DraftGroupName(props: {
  readonly draftId: DraftId | null;
  readonly environmentId: EnvironmentId | undefined;
}) {
  const gt = useGT();
  const { environments } = useEnvironments();
  const { draftId } = props;
  const groupName = useComposerDraftStore((store) =>
    draftId ? (store.getDraftSession(draftId)?.group?.name ?? null) : null,
  );
  // A machine with Thread groups off starts the thread ungrouped, so the draft names no group.
  const sendsToGroup =
    environments.find((entry) => entry.environmentId === props.environmentId)?.serverConfig
      ?.settings.threadGroupsEnabled === true;
  if (groupName === null || !sendsToGroup) return null;
  return (
    <p className="mt-2 flex max-w-full items-center justify-center gap-1.5 text-muted-foreground text-sm">
      <ListTreeIcon aria-hidden className="size-4 shrink-0" />
      <span className="min-w-0 truncate">{gt`In group ${{ name: groupName }}`}</span>
    </p>
  );
}

interface DraftHeroHeadlineProps {
  readonly draftId: DraftId | null;
  readonly activeProjectRef: ScopedProjectRef | null;
  readonly activeProjectTitle: string | null;
}

export function DraftHeroHeadline({
  draftId,
  activeProjectRef,
  activeProjectTitle,
}: DraftHeroHeadlineProps) {
  const gt = useGT();
  const project = useDraftProject({ draftId, activeProjectRef, activeProjectTitle });
  const {
    environments,
    activeProject,
    hasResolvedProject,
    canChooseProject,
    resolvedProjectTitle,
    scratchWorkspaceRoot,
    isScratchDraft,
    openAddProject,
    startScratch,
  } = project;
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const isTriageDraftPrompt = useIsTriageDraft(draftId);
  const projectSelector = canChooseProject ? (
    <DraftProjectCombobox
      project={project}
      align="center"
      trigger={
        <ComboboxTrigger
          render={<InlineButton tone="picker" />}
          data-draft-project-trigger=""
          className="pointer-events-auto min-w-0 max-w-full align-baseline"
        />
      }
    >
      <DraftProjectName
        value={isScratchDraft ? gt`No project` : (resolvedProjectTitle ?? gt`Choose a project`)}
        singleLine
      />
    </DraftProjectCombobox>
  ) : (
    <button
      type="button"
      onClick={openAddProject}
      className="pointer-events-auto inline min-w-0 max-w-full cursor-pointer border-muted-foreground/35 border-b border-dotted text-muted-foreground/60 transition-colors hover:border-muted-foreground/60 hover:text-muted-foreground/80 focus-visible:rounded-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
    >
      <DraftProjectName value={resolvedProjectTitle ?? gt`Add a project`} singleLine />
    </button>
  );

  const noProjectShortcut = shortcutLabelForCommand(keybindings, "chat.newWithoutProject");
  const orStartWithoutProject =
    scratchWorkspaceRoot !== null && !isScratchDraft && (hasResolvedProject || canChooseProject) ? (
      <Tooltip>
        <TooltipTrigger
          render={
            <InlineButton
              tone="muted"
              className="pointer-events-auto"
              onClick={() =>
                void startScratch().then((started) => {
                  if (started) {
                    document.querySelector<HTMLElement>("[data-draft-project-trigger]")?.focus();
                  }
                })
              }
            />
          }
        >
          <T>or start without a project</T>
        </TooltipTrigger>
        {noProjectShortcut ? <TooltipPopup side="bottom">{noProjectShortcut}</TooltipPopup> : null}
      </Tooltip>
    ) : null;

  if (isScratchDraft && isTriageDraftPrompt) {
    const environment = environments.find(
      (entry) => entry.environmentId === activeProject?.environmentId,
    );
    return (
      <TriageDraftHero
        machineLabel={environment?.label ?? null}
        serverVersion={environment?.serverConfig?.environment.serverVersion ?? null}
      />
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col items-center">
      {hasResolvedProject && !isScratchDraft ? (
        <DraftHeroProjectHeading projectName={resolvedProjectTitle ?? gt`Choose a project`}>
          {projectSelector}
        </DraftHeroProjectHeading>
      ) : (
        <h1 className="w-full text-center font-normal text-2xl text-foreground tracking-tight sm:text-3xl">
          {isScratchDraft ? (
            <T>What should we work on?</T>
          ) : canChooseProject ? (
            <T>
              <Var>{projectSelector}</Var> to start
            </T>
          ) : (
            <T>Add a project to start</T>
          )}
        </h1>
      )}
      {scratchWorkspaceRoot === null ? null : (
        <p className="mt-2 flex h-6 w-full items-center justify-center text-sm">
          {isScratchDraft ? projectSelector : orStartWithoutProject}
        </p>
      )}
      <DraftGroupName draftId={draftId} environmentId={activeProjectRef?.environmentId} />
    </div>
  );
}
