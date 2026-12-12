import {
  YUNOO_PROJECT_FILE_NAME,
  type EnvironmentId,
  type YunooProjectFile,
  type YunooProjectFileScript,
} from "@yunoo/contracts";
import { parseYunooProjectFile } from "@yunoo/shared/yunooProjectFile";

import { useProjectFileQuery } from "~/components/files/projectFilesQueryState";

const NO_SCRIPTS: ReadonlyArray<YunooProjectFileScript> = [];

export interface YunooProjectFileState {
  status: "loading" | "missing" | "invalid" | "valid";
  file: YunooProjectFile | null;
  scripts: ReadonlyArray<YunooProjectFileScript>;
  refresh: () => void;
}

export function useYunooProjectFileState(
  environmentId: EnvironmentId,
  cwd: string | null,
): YunooProjectFileState {
  const query = useProjectFileQuery(
    environmentId,
    cwd ?? "",
    YUNOO_PROJECT_FILE_NAME,
    cwd !== null,
  );
  const contents = query.data && !query.data.truncated ? query.data.contents : null;
  const isPending = query.isPending;
  const refresh = query.refresh;
  if (contents === null) {
    return {
      status: isPending ? "loading" : "missing",
      file: null,
      scripts: NO_SCRIPTS,
      refresh,
    } as const;
  }
  const file = parseYunooProjectFile(contents);
  if (file === null) {
    return { status: "invalid", file: null, scripts: NO_SCRIPTS, refresh } as const;
  }
  return { status: "valid", file, scripts: file.scripts ?? NO_SCRIPTS, refresh } as const;
}
