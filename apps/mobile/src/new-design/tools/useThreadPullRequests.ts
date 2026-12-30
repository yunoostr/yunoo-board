import { useNavigation } from "@react-navigation/native";
import { sourceControlClients } from "@yunoo/client-runtime/source-control-clients";
import type { EnvironmentThreadShell } from "@yunoo/client-runtime/state/models";
import { select, useGT } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { useLinkedPullRequestLines } from "../../features/threads/LinkedPullRequestList";
import { changeRequestTermKind } from "../../lib/changeRequestTerm";
import { useNavigateToPullRequest } from "../../native/useOpenPullRequest";
import { useRemoteEnvironmentRuntime } from "../../state/use-remote-environment-registry";

/** What the host of a pull request calls it. */
export function pullRequestTerm(url: string) {
  return changeRequestTermKind(
    (sourceControlClients.findByChangeRequestUrl(url) ?? sourceControlClients.get(undefined))
      .changeRequest,
  );
}

/** The pull requests of a thread, the open ones first, and how to open one or all of them. */
export function useThreadPullRequests(thread: EnvironmentThreadShell) {
  const gt = useGT();
  const navigation = useNavigation();
  const navigateToPullRequest = useNavigateToPullRequest();
  const lines = useLinkedPullRequestLines(
    thread,
    useRemoteEnvironmentRuntime(thread.environmentId),
  );
  const openOne = async (url: string) => {
    const term = pullRequestTerm(url);
    const opened = await navigateToPullRequest(url, {
      environmentId: String(thread.environmentId),
      projectId: String(thread.projectId),
    });
    if (opened) return;
    Dialog.alert(
      gt`${select(
        { term },
        {
          mr: "Unable to open MR",
          cr: "Unable to open change request",
          other: "Unable to open PR",
        },
      )}`,
      gt`${select(
        { term },
        {
          mr: "The merge request could not be opened.",
          cr: "The change request could not be opened.",
          other: "The pull request could not be opened.",
        },
      )}`,
    );
  };
  const openAll = () => {
    const only = lines.length === 1 ? lines[0] : undefined;
    if (only) {
      void openOne(only.link.url);
      return;
    }
    navigation.navigate("ThreadPullRequests", {
      environmentId: String(thread.environmentId),
      threadId: String(thread.id),
    });
  };
  return { lines, openOne, openAll };
}
