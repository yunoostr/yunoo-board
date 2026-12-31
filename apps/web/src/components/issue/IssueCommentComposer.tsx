import { RegistryContext, useAtomValue } from "@effect/atom-react";
import {
  beginIssueCommentPost,
  editIssueCommentDraft,
  finishIssueCommentPost,
  issueCommentDraftAtom,
} from "@yunoo/client-runtime/state/issues";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import type { EnvironmentId, IssueCommentAudience, IssueRef } from "@yunoo/contracts";
import { msg, useGT } from "gt-react";
import { ChevronDownIcon } from "~/icons";
import { useContext, useRef } from "react";
import { flushSync } from "react-dom";

import { m } from "~/i18n/messages";
import { useTextFieldSpeech } from "~/speech/useTextFieldSpeech";
import { issueEnvironment, refreshIssueLists } from "~/state/issues";
import { useAtomCommand } from "~/state/use-atom-command";

import { CommentField } from "../new-design/ticket/CommentField";
import { readableFailure } from "../pullRequest/pullRequestDetail.logic";
import { Button } from "../ui/button";
import { Menu, MenuPopup, MenuRadioGroup, MenuRadioItem, MenuTrigger } from "../ui/menu";
import { toastManager } from "../ui/toast";

/** The field to comment on an issue, in the page, under the last comment. */
export function IssueCommentComposer({
  environmentId,
  reference,
  issueUrl,
  blocked,
  audiences,
}: {
  environmentId: EnvironmentId;
  reference: IssueRef;
  issueUrl: string;
  /** Why the viewer cannot comment here; null when they can. */
  blocked: string | null;
  /** Each comment is an internal note unless the viewer picks a reply to the customer. */
  audiences: boolean;
}) {
  const gt = useGT();
  const registry = useContext(RegistryContext);
  const draftAtom = issueCommentDraftAtom(environmentId, issueUrl);
  const { audience, body, posting: submitting } = useAtomValue(draftAtom);
  const setBody = (body: string) => editIssueCommentDraft(registry, draftAtom, { body });
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const comment = useAtomCommand(issueEnvironment.comment, { reportFailure: false });
  const locked = blocked !== null || submitting;
  const speech = useTextFieldSpeech({
    environmentId,
    projectId: reference.projectId,
    ownerKey: JSON.stringify(["issue-comment", environmentId, reference]),
    text: body,
    textareaRef,
    onTextChange: setBody,
    disabled: locked,
  });

  const submit = async (text: string) => {
    if (blocked !== null) return;
    const pending = beginIssueCommentPost(registry, draftAtom, text);
    if (pending === null) return;
    const form = textareaRef.current?.form;
    if (form?.contains(document.activeElement)) form.focus({ preventScroll: true });
    const result = await comment({
      environmentId,
      input: {
        ...reference,
        body: pending.body,
        ...(audiences ? { audience: pending.audience } : {}),
      },
    });
    flushSync(() =>
      finishIssueCommentPost(registry, draftAtom, pending, result._tag === "Success"),
    );
    if (document.activeElement === form) textareaRef.current?.focus({ preventScroll: true });
    if (result._tag === "Success") refreshIssueLists(environmentId);
    if (result._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: m(msg("The comment could not be posted")),
        description: readableFailure(
          squashAtomCommandFailure(result),
          m(msg("The tracker refused it.")),
        ),
      });
    }
  };
  const submitAfterDictation = () => speech.submitAfterDictation((text) => void submit(text));
  const submitDisabled =
    speech.preparing || (body.trim().length === 0 && !speech.blocksSubmission) || locked;

  const audienceMenu = audiences ? (
    <Menu>
      <MenuTrigger
        render={
          <Button type="button" size="xs" variant="ghost" className="mr-auto" disabled={locked} />
        }
      >
        {audience === "internal" ? gt`Internal note` : gt`Reply to customer`}
        <ChevronDownIcon aria-hidden className="size-3" />
      </MenuTrigger>
      <MenuPopup align="start">
        <MenuRadioGroup
          value={audience}
          onValueChange={(audience: IssueCommentAudience) =>
            editIssueCommentDraft(registry, draftAtom, { audience })
          }
        >
          <MenuRadioItem value="internal" closeOnClick>
            {gt`Internal note`}
          </MenuRadioItem>
          <MenuRadioItem value="public" closeOnClick>
            {gt`Reply to customer`}
          </MenuRadioItem>
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  ) : null;

  return (
    <CommentField
      textareaRef={textareaRef}
      value={body}
      onChange={setBody}
      onSubmit={submitAfterDictation}
      speech={speech}
      locked={locked}
      sending={submitting}
      submitDisabled={submitDisabled}
      label={gt`Add a comment`}
      placeholder={blocked ?? gt`Write a comment`}
      highlighted={audiences && audience === "internal"}
      options={audienceMenu}
    />
  );
}
