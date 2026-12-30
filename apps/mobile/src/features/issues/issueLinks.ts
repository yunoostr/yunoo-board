import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation } from "@react-navigation/native";
import { sourceControlClients } from "@yunoo/client-runtime/source-control-clients";
import { visibleLinkedThreads } from "@yunoo/client-runtime/state/threads";
import type { IssueLinkedPullRequest } from "@yunoo/contracts";

import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { useEnvironmentServerConfig } from "../../state/entities";
import { issueEnvironment } from "../../state/issues";
import { useEnvironmentQuery } from "../../state/query";
import { environmentThreadShells } from "../../state/threads";
import { issueTarget, type IssueParams } from "./issueParams";

/** Opens a pull request an issue links: here when the tracker is its git host, else in a browser. */
export function useOpenLinkedPullRequest(params: IssueParams) {
  const navigation = useNavigation();
  // Only a git host's tracker shares its host with the change request it links.
  const sameHost = sourceControlClients.find(params.tracker) !== undefined;
  return (link: IssueLinkedPullRequest) =>
    sameHost
      ? navigation.dispatch(
          StackActions.push("PullRequest", {
            environmentId: params.environmentId,
            projectId: params.projectId,
            repository: link.repository,
            number: link.number,
            ...(params.host ? { host: params.host } : {}),
          }),
        )
      : void tryOpenExternalUrl(link.url);
}

/** The threads an issue is linked to, most recently active first, without the hidden ones. */
export function useIssueLinkedThreads(params: IssueParams, host: string) {
  const { environmentId, input } = issueTarget(params);
  const listsThreads =
    useEnvironmentServerConfig(environmentId)?.environment.capabilities.issueLinkedThreads === true;
  const relations = useEnvironmentQuery(
    listsThreads
      ? issueEnvironment.linkedThreads({
          environmentId,
          input: { tracker: input.tracker, host, scope: input.scope, key: input.key },
        })
      : null,
  );
  const hiddenKeys = useAtomValue(environmentThreadShells.hiddenThreadKeysAtom);
  const hidingAnywhere = useAtomValue(environmentThreadShells.anyEnvironmentHidingAtom);
  const loadedThreadRefs = useAtomValue(
    environmentThreadShells.environmentThreadRefsAtom(environmentId),
  );
  return visibleLinkedThreads(
    relations.data?.threads ?? [],
    environmentId,
    loadedThreadRefs,
    hiddenKeys,
    hidingAnywhere,
  );
}
