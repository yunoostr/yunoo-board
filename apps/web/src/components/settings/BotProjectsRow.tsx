import { findProjectByPath, inferProjectTitleFromPath } from "@yunoo/client-runtime/state/projects";
import { thrownErrorMessage } from "@yunoo/client-runtime/errors";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  type Bot,
  type BotUpdateInput,
  type EnvironmentId,
} from "@yunoo/contracts";
import { useAtomValue } from "@effect/atom-react";
import { useGT, useMessages } from "gt-react";
import { FolderPlusIcon, PlusIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { isElectron } from "~/env";
import { ensureLocalApi } from "~/localApi";
import { newProjectId } from "~/lib/utils";
import { useProjects } from "~/state/entities";
import { localEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { projectEnvironment } from "~/state/projects";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import {
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuItem,
  MenuItemLabel,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { BotFieldError, type BotSave } from "./BotFieldError";
import { SettingsRow } from "./settingsLayout";

/** Adds a folder of the bot's machine as a project, and gives it to the bot. */
export function AddFolderDialog(props: {
  environmentId: EnvironmentId;
  bot: Bot;
  save: BotSave;
  onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const projects = useProjects();
  const isLocal = useAtomValue(localEnvironmentIdAtom) === props.environmentId;
  const createProject = useAtomCommand(projectEnvironment.create, { reportFailure: false });
  const [folder, setFolder] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const browse = async () => {
    const picked = await ensureLocalApi().dialogs.pickFolder();
    if (picked !== null) setFolder(picked);
  };

  const add = async () => {
    const workspaceRoot = folder.trim();
    if (workspaceRoot === "") return;
    setPending(true);
    setError(null);
    const known = findProjectByPath(
      projects.filter((project) => project.environmentId === props.environmentId),
      workspaceRoot,
    );
    let projectId = known?.id;
    if (projectId === undefined) {
      const created = newProjectId();
      const result = await createProject({
        environmentId: props.environmentId,
        input: {
          projectId: created,
          title: inferProjectTitleFromPath(workspaceRoot),
          workspaceRoot,
          createWorkspaceRootIfMissing: false,
          defaultModelSelection: null,
        },
      });
      if (result._tag !== "Success") {
        setPending(false);
        setError(
          thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`Could not add the folder.`,
        );
        return;
      }
      projectId = created;
    }
    const saveError = await props.save({ addProjects: [projectId] });
    setPending(false);
    if (saveError === null) props.onClose();
    else setError(saveError);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && props.onClose()}>
      <DialogPopup className="sm:max-w-lg">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            void add();
          }}
        >
          <DialogHeader>
            <DialogTitle>{gt`Add folder`}</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-2">
              <p className="text-sm text-muted-foreground">
                {gt`The folder becomes a project in Yunoo, and ${{ name: props.bot.name }} works on it.`}
              </p>
              <div className="flex gap-2">
                <Input
                  autoFocus
                  aria-label={gt`Folder`}
                  placeholder={gt`Absolute path of the folder`}
                  value={folder}
                  onChange={(event) => setFolder(event.target.value)}
                />
                {isElectron && isLocal ? (
                  <Button type="button" variant="outline" onClick={() => void browse()}>
                    {gt`Browse`}
                  </Button>
                ) : null}
              </div>
              <BotFieldError message={error} />
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={props.onClose}>
              {gt`Cancel`}
            </Button>
            <Button type="submit" disabled={pending || folder.trim() === ""}>
              {gt`Add folder`}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

export function BotProjectsRow(props: {
  environmentId: EnvironmentId;
  bot: Bot;
  save: BotSave;
  /** For a caller in a popover, which would cover the dialog: it opens `AddFolderDialog` itself. */
  onAddFolder?: () => void;
}) {
  const gt = useGT();
  const [error, setError] = useState<string | null>(null);
  const [folderOpen, setFolderOpen] = useState(false);
  const canAdd = useEnvironmentScope(props.environmentId, AuthOrchestrationOperateScope);
  const projects = useProjects().filter(
    (project) => project.environmentId === props.environmentId && project.isScratch !== true,
  );
  const chosen = new Set(props.bot.projects);
  const offered = projects.filter(
    (project) => project.archivedAt == null || chosen.has(project.id),
  );
  const change = async (fields: Pick<BotUpdateInput, "addProjects" | "removeProjects">) =>
    setError(await props.save(fields));

  return (
    <SettingsRow
      title={gt`Projects`}
      description={gt`The projects the bot works on. Changes save right away.`}
      status={<BotFieldError message={error} />}
      control={
        <Menu>
          <MenuTrigger render={<Button size="sm" variant="outline" />}>
            <PlusIcon />
            {gt`Add project`}
          </MenuTrigger>
          <MenuPopup align="end" className="max-h-80 min-w-64">
            <MenuGroup>
              {offered.length === 0 ? (
                <MenuItem disabled>{gt`No projects yet`}</MenuItem>
              ) : (
                offered.map((project) => (
                  <MenuCheckboxItem
                    key={project.id}
                    checked={chosen.has(project.id)}
                    closeOnClick={false}
                    onCheckedChange={(next) =>
                      void change(
                        next ? { addProjects: [project.id] } : { removeProjects: [project.id] },
                      )
                    }
                  >
                    <MenuItemLabel>{project.title}</MenuItemLabel>
                  </MenuCheckboxItem>
                ))
              )}
            </MenuGroup>
            <MenuSeparator />
            <MenuItem disabled={!canAdd} onClick={props.onAddFolder ?? (() => setFolderOpen(true))}>
              <FolderPlusIcon />
              {gt`Add folder…`}
            </MenuItem>
          </MenuPopup>
        </Menu>
      }
    >
      {props.bot.projects.length === 0 ? null : (
        <ul className="my-2 flex flex-wrap gap-1.5">
          {props.bot.projects.map((id) => (
            <li
              key={id}
              className="flex items-center gap-1 rounded-md border bg-muted/40 py-0.5 ps-2 pe-0.5 text-xs"
            >
              {projects.find((project) => project.id === id)?.title ?? id}
              <button
                type="button"
                aria-label={gt`Remove ${{ name: projects.find((project) => project.id === id)?.title ?? id }}`}
                className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                onClick={() => void change({ removeProjects: [id] })}
              >
                <XIcon className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {folderOpen ? (
        <AddFolderDialog
          environmentId={props.environmentId}
          bot={props.bot}
          save={props.save}
          onClose={() => setFolderOpen(false)}
        />
      ) : null}
    </SettingsRow>
  );
}
