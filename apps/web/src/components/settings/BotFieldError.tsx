import type { BotUpdateInput } from "@yunoo/contracts";

export function BotFieldError({ message }: { message: string | null }) {
  return message === null ? null : (
    <span role="alert" className="text-destructive">
      {message}
    </span>
  );
}

export type BotSave = (fields: Omit<BotUpdateInput, "id">) => Promise<string | null>;
