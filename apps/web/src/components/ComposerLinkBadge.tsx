import { Node } from "@tiptap/core";
import { closeHistory } from "@tiptap/pm/history";
import { NodeViewWrapper, type NodeViewProps, ReactNodeViewRenderer } from "@tiptap/react";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ProjectId } from "@yunoo/contracts";
import {
  mayContainStandaloneIssueLink,
  resolveIssueLinkTarget,
} from "@yunoo/client-runtime/issue-links";
import { use } from "react";

import { asWrittenAddress, settleLinkBadges } from "~/composer-link-badges";
import { linkHrefOf } from "~/composer-editor-mentions";
import { COMPOSER_LINK } from "~/composer-rich-text-doc";
import { usePullRequestPreviewTarget } from "~/lib/openPullRequestLink";
import { useProjects } from "~/state/entities";
import { issueTrackerEnvironment } from "~/state/issueTrackers";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { MarkdownLinkBadge } from "./chat/MarkdownLinkBadge";
import { ComposerContextActionsContext } from "./composerContextActions";
import { CHIP_NODE_SELECTION_CLASS_NAME } from "./composerInlineChip";
import { BadgeToAddressContext } from "./LinkCard";
import { isPlainPress, PreviewCardMode } from "./ui/preview-card";

/** What the app itself can show for an address, found as the chat finds it. */
function useLinkTargets(
  environmentId: EnvironmentId | null,
  projectId: ProjectId | undefined,
  href: string,
) {
  const projects = useProjects().filter((project) => project.environmentId === environmentId);
  const hasIssues =
    useAtomValue(serverEnvironment.configValueAtom(environmentId))?.environment.capabilities
      .issues === true;
  const trackers =
    useEnvironmentQuery(
      hasIssues && environmentId !== null && mayContainStandaloneIssueLink(href)
        ? issueTrackerEnvironment.connections({ environmentId, input: {} })
        : null,
    ).data ?? undefined;
  const pullRequest = usePullRequestPreviewTarget(environmentId, href, projectId)?.input ?? null;
  return {
    trackers,
    pullRequest,
    isPullRequestHostKnown: projects.some(
      (project) => project.id === pullRequest?.projectId && Boolean(project.repositoryIdentity),
    ),
    issue: hasIssues
      ? (resolveIssueLinkTarget({ url: href, projects, trackers })?.ref ?? null)
      : null,
  };
}

function ComposerLinkNodeView({ node, editor, getPos }: NodeViewProps) {
  const actions = use(ComposerContextActionsContext);
  const source = String(node.attrs.source);
  // The address the bot receives is the only one a badge has.
  const href = linkHrefOf(source) ?? "";
  const { trackers, ...targets } = useLinkTargets(actions.environmentId, actions.projectId, href);
  const showAddress = () => {
    const pos = getPos();
    if (pos === undefined) return;
    const { schema, tr } = editor.state;
    editor.view.dispatch(
      closeHistory(
        asWrittenAddress(tr.replaceWith(pos, pos + node.nodeSize, schema.text(source, node.marks))),
      ),
    );
    editor.commands.focus(pos + source.length);
  };
  return (
    <NodeViewWrapper as="span" className={CHIP_NODE_SELECTION_CLASS_NAME}>
      <PreviewCardMode value="press">
        <BadgeToAddressContext value={editor.isEditable ? showAddress : null}>
          <MarkdownLinkBadge
            {...targets}
            key={href}
            environmentId={actions.environmentId}
            href={href}
            label={source}
            place={undefined}
            link={
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                draggable={false}
                spellCheck={false}
                onClick={(event) => {
                  if (!isPlainPress(event)) {
                    actions.openLink(event, href, trackers);
                    return;
                  }
                  // Someone writing wants to see what a badge is, not to leave: its card opens. The
                  // click selected the badge, which the next letter typed would have replaced.
                  const pos = getPos();
                  if (pos !== undefined) editor.commands.setTextSelection(pos + node.nodeSize);
                }}
                onAuxClick={(event) => actions.openLink(event, href, trackers)}
              />
            }
          >
            {source}
          </MarkdownLinkBadge>
        </BadgeToAddressContext>
      </PreviewCardMode>
    </NodeViewWrapper>
  );
}

/** A web address of the draft, drawn as the badge it will be in the sent message. */
export const ComposerLinkExtension = Node.create({
  name: COMPOSER_LINK,
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      source: { default: "" },
    };
  },
  parseHTML() {
    return [
      {
        tag: "span[data-composer-link]",
        getAttrs: (element) => (linkHrefOf(element.getAttribute("source") ?? "") ? null : false),
      },
    ];
  },
  renderHTML({ HTMLAttributes }) {
    return ["span", { "data-composer-link": "", ...HTMLAttributes }];
  },
  renderText({ node }) {
    return String(node.attrs.source);
  },
  addNodeView() {
    return ReactNodeViewRenderer(ComposerLinkNodeView);
  },
  addProseMirrorPlugins() {
    return [settleLinkBadges()];
  },
});

/** The same badge inside a control of its own: it neither opens nor shows its card. */
export function InertLinkBadge({
  environmentId,
  source,
}: {
  environmentId: EnvironmentId | null;
  source: string;
}) {
  const href = linkHrefOf(source) ?? "";
  const { trackers: _, ...targets } = useLinkTargets(environmentId, undefined, href);
  return (
    <PreviewCardMode value="none">
      <MarkdownLinkBadge
        {...targets}
        key={href}
        environmentId={environmentId}
        href={href}
        label={source}
        place={undefined}
        link={<span />}
      >
        {source}
      </MarkdownLinkBadge>
    </PreviewCardMode>
  );
}
