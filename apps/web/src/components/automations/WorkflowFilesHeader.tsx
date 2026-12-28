import { useNavigate } from "@tanstack/react-router";
import type { EnvironmentId } from "@yunoo/contracts";
import { useGT } from "gt-react";
import type { MouseEvent } from "react";

import { type FileContextMenuAction, useFileContextMenu } from "~/fileContextMenu";
import { readLocalApi } from "~/localApi";
import { useEnvironments } from "~/state/environments";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { WorkspaceBreadcrumbText } from "../WorkspaceBreadcrumb";
import { useWorkflowFilesEnvironmentIds } from "../workflows/useWorkflowEnvironmentIds";

/** Whose files the page shows, when several machines have some. */
export function WorkflowFilesMachine(props: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const navigate = useNavigate();
  const { environments } = useEnvironments();
  const ids = useWorkflowFilesEnvironmentIds();
  const { environmentId } = props;
  const labelOf = (id: EnvironmentId) =>
    environments.find((environment) => environment.environmentId === id)?.label ?? id;
  if (ids.every((id) => id === environmentId)) return null;
  return (
    <Select
      value={environmentId}
      onValueChange={(value) => {
        if (value === null || value === environmentId) return;
        void navigate({
          to: "/automations/$environmentId/code",
          params: { environmentId: value },
          search: { files: true },
          replace: true,
        });
      }}
    >
      <SelectTrigger
        size="sm"
        className="w-auto max-w-72 max-md:max-w-32"
        aria-label={gt({ context: "a Yunoo server to pick" })`Environment`}
      >
        <SelectValue>{labelOf(environmentId)}</SelectValue>
      </SelectTrigger>
      <SelectPopup>
        {ids.map((id) => (
          <SelectItem key={id} value={id}>
            {labelOf(id)}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

const COPY_PATH = "copy-path";

/** The open file's name. A right click offers its path, and the editors on its machine. */
export function WorkflowFileName(props: {
  readonly environmentId: EnvironmentId;
  readonly file: string;
  /** The folder it is in can be asked for. */
  readonly canRead: boolean;
}) {
  const gt = useGT();
  const { environmentId, file } = props;
  const definitions = useEnvironmentQuery(
    props.canRead ? serverEnvironment.workflowDefinition({ environmentId, input: {} }) : null,
  );
  const fileMenu = useFileContextMenu(environmentId);
  const directory = definitions.data?.directory;
  const showMenu = (event: MouseEvent) => {
    const api = readLocalApi();
    if (api === undefined || directory === undefined) return;
    event.preventDefault();
    const path = `${directory}/${file}`;
    const target = { environmentId, filePath: path, workspaceRoot: undefined };
    void api.contextMenu
      .show([{ id: COPY_PATH, label: gt`Copy path` }, ...fileMenu.buildItems(target)], {
        x: event.clientX,
        y: event.clientY,
      })
      .then((picked) => {
        if (picked === null) return;
        if (picked === COPY_PATH) return void navigator.clipboard.writeText(path);
        return fileMenu.activate(picked as FileContextMenuAction, target);
      });
  };
  return (
    <span className="min-w-0" onContextMenu={showMenu}>
      <WorkspaceBreadcrumbText className="font-mono">{file}</WorkspaceBreadcrumbText>
    </span>
  );
}
