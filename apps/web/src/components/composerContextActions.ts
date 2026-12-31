import type { EnvironmentId, IssueTrackerConnectionList, ProjectId } from "@yunoo/contracts";
import { createContext, type MouseEvent } from "react";

export interface ComposerContextActions {
  environmentId: EnvironmentId | null;
  cwd?: string | undefined;
  projectId?: ProjectId | undefined;
  /** True where `bot:<id>` is a mention: a new thread, which hands the message to that bot, or a bot's thread, where it names a bot to write to. */
  botMentions?: boolean | undefined;
  /** True in a bot's thread, where `project:<id>` names one of its projects. */
  projectMentions?: boolean | undefined;
  expandImage: (imageId: string) => void;
  expandVideo: (fileId: string) => void;
  openFile: (fileId: string) => void;
  openMention: (path: string) => void;
  openPullRequest: (event: MouseEvent<HTMLElement>, url: string) => void;
  /** Opens a web address as a link of the chat does. */
  openLink: (
    event: MouseEvent<HTMLElement>,
    url: string,
    trackers: IssueTrackerConnectionList | undefined,
  ) => void;
}

export const ComposerContextActionsContext = createContext<ComposerContextActions>({
  environmentId: null,
  expandImage: () => {},
  expandVideo: () => {},
  openFile: () => {},
  openMention: () => {},
  openPullRequest: () => {},
  openLink: () => {},
});

/** Takes the chip it is read from out of the text. Null for one that is not in an editor. */
export const RemoveContextChipContext = createContext<(() => void) | null>(null);
