import type {
  ProviderApprovalDecision,
  ProviderApprovalOption,
  ProviderApprovalProjectRules,
} from "@yunoo/contracts";
import { T, useGT } from "gt-react";
import { EllipsisIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { ProjectRulesText } from "../../inbox/InboxApprovalDetail";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogFooter,
  AlertDialogPopup,
} from "../../ui/alert-dialog";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../ui/menu";
import {
  AnswerButton,
  RequestButton,
  RequestError,
  RequestFooter,
  RequestFooterSpace,
} from "./RequestCard";
import { usePressGuard } from "./pressGuard";

/** An answer as its button says it, with what its provider warns of. */
export interface ApprovalAnswer {
  readonly label: string;
  readonly warning?: string | undefined;
}

/**
 * The answers to an approval: refuse and allow, then what else its provider offers behind "…".
 * Each sends the same decision as in the current design.
 */
export function ApprovalAnswers({
  shown,
  allow,
  refuse,
  more,
  projectRules = null,
  disabled,
  error,
  start,
  className,
  onAnswer,
}: {
  /** All that the request shows: an answer counts only once it has been on screen for a moment. */
  readonly shown: string;
  /** Null when it is not offered. */
  readonly allow: ApprovalAnswer | null;
  readonly refuse: ApprovalAnswer | null;
  /** Everything but plain yes, plain no and the project's rules. */
  readonly more: ReadonlyArray<ProviderApprovalOption>;
  readonly projectRules?: ProviderApprovalProjectRules | null;
  readonly disabled: boolean;
  readonly error: string | null;
  /** A word or a link on the left. */
  readonly start?: ReactNode;
  readonly className?: string | undefined;
  readonly onAnswer: (decision: ProviderApprovalDecision) => void;
}) {
  const gt = useGT();
  const isMeant = usePressGuard(shown);
  // What was on screen when the rules were asked for: the confirmation is for that alone.
  const [confirming, setConfirming] = useState<string | null>(null);
  const warnings = [...new Set([allow?.warning, refuse?.warning].filter((each) => each))];
  return (
    <>
      <RequestFooter className={className}>
        {start}
        <RequestFooterSpace />
        {more.length === 0 && projectRules === null ? null : (
          <Menu>
            <MenuTrigger
              disabled={disabled}
              render={
                <RequestButton
                  variant="ghost"
                  size="icon-xs"
                  className="w-(--nd-control-height) sm:w-(--nd-control-height)"
                  aria-label={gt`Other answers`}
                />
              }
            >
              <EllipsisIcon aria-hidden />
            </MenuTrigger>
            <MenuPopup align="end" width="content">
              {more.map((option) => (
                <MenuItem
                  key={option.decision}
                  disabled={disabled}
                  onClick={(event) => {
                    if (isMeant(event)) onAnswer(option.decision);
                  }}
                >
                  <span className="min-w-0 max-w-80 whitespace-normal wrap-anywhere">
                    <span className="block">{option.label}</span>
                    {option.warning === undefined ? null : (
                      <span className="block text-xs text-warning-foreground">
                        {option.warning}
                      </span>
                    )}
                  </span>
                </MenuItem>
              ))}
              {projectRules === null ? null : (
                <MenuItem disabled={disabled} onClick={() => setConfirming(shown)}>
                  {gt`Always allow in this project…`}
                </MenuItem>
              )}
            </MenuPopup>
          </Menu>
        )}
        {refuse === null ? null : (
          <AnswerButton shown={shown} disabled={disabled} onAnswer={() => onAnswer("decline")}>
            {refuse.label}
          </AnswerButton>
        )}
        {allow === null ? null : (
          <AnswerButton
            shown={shown}
            variant="default"
            disabled={disabled}
            onAnswer={() => onAnswer("accept")}
          >
            {allow.label}
          </AnswerButton>
        )}
        {warnings.map((warning) => (
          <p key={warning} className="w-full text-end text-xs text-warning-foreground">
            {warning}
          </p>
        ))}
      </RequestFooter>
      <RequestError>{error}</RequestError>
      {projectRules === null ? null : (
        <AlertDialog
          open={confirming === shown && !disabled}
          onOpenChange={(open) => setConfirming(open ? shown : null)}
        >
          <AlertDialogPopup>
            <ProjectRulesText projectRules={projectRules} />
            <AlertDialogFooter>
              <AlertDialogClose render={<RequestButton />}>
                <T>Cancel</T>
              </AlertDialogClose>
              <AnswerButton
                shown={shown}
                variant="default"
                onAnswer={() => {
                  setConfirming(null);
                  onAnswer("acceptAlways");
                }}
              >
                <T>Save and approve</T>
              </AnswerButton>
            </AlertDialogFooter>
          </AlertDialogPopup>
        </AlertDialog>
      )}
    </>
  );
}
