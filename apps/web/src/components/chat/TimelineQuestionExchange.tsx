import { userInputQuestionParts } from "@yunoo/client-runtime/state/inbox";
import { getQuestionAnswerText } from "@yunoo/client-runtime/work-log/user-input";
import type {
  OrchestrationV2UserInputQuestion,
  UserInputAttachmentAnswerPayload,
} from "@yunoo/contracts";
import { useGT } from "gt-react";
import { use } from "react";

import { useAssetUrls } from "../../assets/assetUrls";
import ChatMarkdown from "../ChatMarkdown";
import { MessageAuthorHeading, TimelineRowTimestamp } from "./TimelineRowParts";
import { TimelineRowCtx } from "./timelineRowContext";

/**
 * An answered question, read like any exchange: what the agent asked, then what the user chose or
 * wrote. Each answer sits under its own question.
 */
export function TimelineQuestionExchange({
  answer,
  questions,
  createdAt,
}: {
  answer: UserInputAttachmentAnswerPayload;
  questions: ReadonlyArray<OrchestrationV2UserInputQuestion>;
  createdAt: string;
}) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const attachments = Object.values(answer.attachmentsByQuestionId).flat();
  const urls = useAssetUrls(
    ctx.activeThreadEnvironmentId,
    attachments.map((attachment) => ({
      _tag: "attachment" as const,
      attachmentId: attachment.id,
    })),
  );
  const parts = userInputQuestionParts(questions);
  const questionMarkdown = (text: string, className: string) => (
    <ChatMarkdown
      text={text}
      cwd={ctx.markdownCwd}
      threadRef={ctx.threadRef ?? undefined}
      lineBreaks
      className={className}
    />
  );
  return (
    <div
      className="group/timeline-row flex min-w-0 flex-col gap-3 py-1"
      data-v2-item-type="user_input_request"
      data-question-exchange
    >
      {parts.questions.map((part, index) => {
        const given = answer.answers[part.id];
        const text =
          Array.isArray(given) && given.length === 0
            ? gt`None selected`
            : getQuestionAnswerText(given, questions[index]);
        const attached = answer.attachmentsByQuestionId[part.id] ?? [];
        const context = [index === 0 ? parts.context : null, part.context]
          .filter((value) => value !== null)
          .join("\n\n");
        return (
          <div key={part.id} className="flex min-w-0 flex-col gap-2">
            <div className="min-w-0 px-1 wrap-anywhere" data-thread-find-text="true">
              <MessageAuthorHeading>Yunoo</MessageAuthorHeading>
              {context === "" ? null : questionMarkdown(context, "text-muted-foreground")}
              {questionMarkdown(part.title, "font-semibold text-foreground")}
            </div>
            {text === "" && attached.length === 0 ? null : (
              <div
                className="flex max-w-[80%] min-w-0 flex-col gap-2 self-end rounded-2xl bg-message px-3.5 py-2 text-message-foreground"
                data-user-message-bubble=""
                data-message-surface=""
              >
                <MessageAuthorHeading>
                  {gt({ context: "author of the user's own message" })`You`}
                </MessageAuthorHeading>
                {text === "" ? null : (
                  <p
                    className="text-sm/relaxed whitespace-pre-wrap wrap-anywhere"
                    dir="auto"
                    data-thread-find-text="true"
                  >
                    {text}
                  </p>
                )}
                {attached.length === 0 ? null : (
                  <div className="flex flex-wrap gap-2">
                    {attached.map((attachment) => {
                      const url = urls[attachments.indexOf(attachment)];
                      return (
                        <a
                          key={attachment.id}
                          href={url ?? undefined}
                          target="_blank"
                          rel="noreferrer"
                          className="text-sm underline"
                        >
                          {attachment.type === "image" && url ? (
                            <img
                              src={url}
                              alt={attachment.name}
                              className="h-20 max-w-32 rounded object-contain"
                            />
                          ) : (
                            attachment.name
                          )}
                        </a>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
      <div className="flex min-h-4 justify-end pe-1">
        <TimelineRowTimestamp createdAt={createdAt} timestampFormat={ctx.timestampFormat} />
      </div>
    </div>
  );
}
