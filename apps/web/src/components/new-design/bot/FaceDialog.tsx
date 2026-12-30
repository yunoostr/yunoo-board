import type { Bot, EnvironmentId } from "@yunoo/contracts";
import { useGT } from "gt-react";

import { useEditLook } from "../../bots/useEditLook";
import { Dialog, DialogDescription, DialogPopup, DialogTitle } from "../../ui/dialog";
import { FlatDraftFace, FlatFace } from "../FlatFace";
import { PageButton } from "../PageButton";
import { FaceChoices, FaceTools } from "./FaceChoices";

const FACE_SIZE = 104;

/** Changes the face of a bot, and nothing else of it. */
export function FaceDialog(props: {
  readonly environmentId: EnvironmentId;
  readonly bot: Bot;
  readonly onClose: () => void;
}) {
  const { bot, environmentId, onClose } = props;
  const gt = useGT();
  const { draft, keepsPhoto, hasPhoto, team, choice, saving, canSave, save } = useEditLook(props);
  return (
    // What is on screen while it is saved is what is saved, so it closes only once it is known.
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogPopup className="max-w-140">
        <form
          className="@container flex min-h-0 flex-col text-nd-body text-nd-text"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <div className="min-h-0 overflow-y-auto px-5 pt-5">
            <DialogTitle>
              <span className="block truncate pe-8 text-base text-nd-text">
                {gt`${{ name: bot.name }}'s face`}
              </span>
            </DialogTitle>
            <DialogDescription className="mt-1">
              <span className="text-nd-body text-nd-text-muted">
                {gt`Only its face changes. Its threads and its memory stay the same.`}
              </span>
            </DialogDescription>
            <div className="mt-3 mb-5 flex justify-center">
              {keepsPhoto ? (
                <FlatFace environmentId={environmentId} bot={bot} mood="idle" size={FACE_SIZE} />
              ) : (
                <FlatDraftFace draft={draft} mood="idle" size={FACE_SIZE} />
              )}
            </div>
            <FaceChoices
              compact
              look={draft}
              worn={!hasPhoto}
              disabled={saving}
              team={team}
              onChange={choice.wear}
            />
          </div>
          <div className="px-5 pb-5">
            {choice.error === null ? null : (
              <p role="alert" className="mb-3 text-destructive-foreground">
                {choice.error}
              </p>
            )}
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <FaceTools choice={choice} hasPhoto={hasPhoto} disabled={saving} />
              <div className="ms-auto flex gap-1.5">
                <PageButton disabled={saving} onClick={onClose}>
                  {gt`Cancel`}
                </PageButton>
                <PageButton primary type="submit" disabled={!canSave} aria-disabled={saving}>
                  {gt({ context: "keeps a bot's new face" })`Keep`}
                </PageButton>
              </div>
            </div>
          </div>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
