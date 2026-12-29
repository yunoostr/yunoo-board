import {
  isAtomCommandOutcomeUnknown,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import { completeBotLayout } from "@yunoo/client-runtime/state/bots";
import {
  type Bot,
  type EnvironmentId,
  type McpServerAccess,
  McpServerAccessError,
} from "@yunoo/contracts";
import { part, plural, T, useGT, Var } from "gt-react";
import * as Schema from "effect/Schema";
import { MessageSquareIcon } from "lucide-react";
import { type ReactNode, useId, useState } from "react";

import { useBotLayouts, useBotsOf } from "~/state/bots";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { StillBotAvatar } from "../../bots/BotAvatar";
import { Button } from "../../ui/button";
import { Checkbox } from "../../ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../ui/dialog";
import { Radio, RadioGroup } from "../../ui/radio-group";
import { type AccessDraft, accessDraft, accessOf, type ServerBot } from "./serverAccess.logic";

const EMPTY_LAYOUT = { ungrouped: [], groups: [] };
const isAccessError = Schema.is(McpServerAccessError);

function useAccessProblem() {
  const gt = useGT();
  return (
    failure: ReturnType<typeof squashAtomCommandFailure>,
    outcomeUnknown: boolean,
  ): string => {
    switch (isAccessError(failure) ? failure.reason : null) {
      case "server-gone":
        return gt`This server was removed.`;
      case "changed":
        return gt`Someone changed this choice meanwhile. Close this window and look at it again.`;
      case "bot-gone":
        return gt`A bot you checked was removed or made again meanwhile. Close this window and choose again.`;
      case "unavailable":
        return gt`Your bots could not be read. Nothing was changed.`;
      case null:
        return outcomeUnknown
          ? gt`The connection was cut: check who has this server.`
          : gt`Could not save. Nothing was changed.`;
    }
  };
}

function CheckRow(props: {
  readonly icon: ReactNode;
  readonly name: string;
  readonly description?: ReactNode;
  readonly checked: boolean;
  readonly disabled?: boolean;
  readonly onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-center gap-3 rounded-lg py-2 has-disabled:cursor-default">
      <span className="flex size-7 shrink-0 items-center justify-center">{props.icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{props.name}</span>
        {props.description === undefined ? null : (
          <span className="block truncate text-xs text-muted-foreground">{props.description}</span>
        )}
      </span>
      <Checkbox
        aria-label={props.name}
        checked={props.checked}
        disabled={props.disabled === true}
        onCheckedChange={props.onChange}
      />
    </label>
  );
}

function ServerAccessForm(props: {
  readonly environmentId: EnvironmentId;
  readonly server: string;
  readonly name: string;
  readonly access: McpServerAccess | undefined;
  readonly bots: ReadonlyArray<Bot>;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const everyoneId = useId();
  const someId = useId();
  const problemOf = useAccessProblem();
  const setAccess = useAtomCommand(serverEnvironment.setMcpServerAccess, { reportFailure: false });
  // What the owner decides from. The save is refused when it is no longer what is saved.
  const [seen] = useState(props.access);
  const [draft, setDraft] = useState<AccessDraft>(() => accessDraft(props.access, props.bots));
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const { bots, environmentId } = props;
  const layout = completeBotLayout(
    bots,
    useBotLayouts().find((entry) => entry.environmentId === environmentId)?.layout ?? EMPTY_LAYOUT,
  );
  const byId = new Map(bots.map((bot) => [bot.id, bot]));
  const sections = [
    { id: "", name: null, botIds: layout.ungrouped },
    ...layout.groups.map((group) => ({ id: group.id, name: group.name, botIds: group.botIds })),
  ].filter((section) => section.botIds.length > 0);
  // Named by the choice, and no longer in the list of bots.
  const missing = seen?.bots.filter((bot) => !byId.has(bot.id)) ?? [];
  const has = (id: string) => draft.chosen.some((bot) => bot.id === id);
  const toggle = (bot: ServerBot, checked: boolean) =>
    setDraft((current) => ({
      ...current,
      chosen: [...current.chosen.filter((other) => other.id !== bot.id), ...(checked ? [bot] : [])],
    }));
  const save = async () => {
    setSaving(true);
    setFailure(null);
    const result = await setAccess({
      environmentId,
      input: { server: props.server, access: accessOf(draft), seen: seen ?? null },
    });
    setSaving(false);
    if (result._tag === "Failure") {
      setFailure(problemOf(squashAtomCommandFailure(result), isAtomCommandOutcomeUnknown(result)));
    } else {
      props.onClose();
    }
  };
  const count = draft.chosen.length;
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          <T>
            Who gets <Var>{props.name}</Var>?
          </T>
        </DialogTitle>
        <DialogDescription>
          <T>A bot you leave out does not see this server and cannot use it.</T>
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <RadioGroup
          aria-label={gt`Who gets it`}
          value={draft.everyone ? "everyone" : "some"}
          onValueChange={(value) =>
            setDraft((current) => ({ ...current, everyone: value === "everyone" }))
          }
        >
          <label htmlFor={everyoneId} className="flex cursor-pointer items-start gap-3">
            <Radio id={everyoneId} value="everyone" className="mt-0.5" />
            <span className="text-sm">
              <span className="block font-medium">
                <T>All your bots and all your threads</T>
              </span>
              <span className="block text-xs text-muted-foreground">
                <T>Those you create later too.</T>
              </span>
            </span>
          </label>
          <label htmlFor={someId} className="flex cursor-pointer items-start gap-3">
            <Radio id={someId} value="some" className="mt-0.5" />
            <span className="text-sm font-medium">
              <T>Only the ones I check</T>
            </span>
          </label>
        </RadioGroup>
        {draft.everyone ? null : (
          <div className="border-t pt-2">
            {sections.map((section) => (
              <div key={section.id} role="group" aria-label={section.name ?? undefined}>
                {section.name === null ? null : (
                  <div className="pt-3 pb-1 text-xs font-medium text-muted-foreground">
                    {section.name}
                  </div>
                )}
                {section.botIds.flatMap((id) => {
                  const bot = byId.get(id);
                  if (bot === undefined) return [];
                  const unreadable = bot.settingsNotice !== undefined;
                  const held = seen?.bots.find((other) => other.id === id);
                  return [
                    <CheckRow
                      key={id}
                      icon={<StillBotAvatar environmentId={environmentId} bot={bot} size={28} />}
                      name={bot.name}
                      description={
                        unreadable ? (
                          <T>Its file cannot be read: no access until it is repaired</T>
                        ) : (
                          bot.role
                        )
                      }
                      checked={has(id)}
                      // It can keep what it was given or lose it, not be given more.
                      disabled={unreadable && held === undefined}
                      onChange={(checked) =>
                        toggle(unreadable && held ? held : { id, since: bot.createdAt }, checked)
                      }
                    />,
                  ];
                })}
              </div>
            ))}
            {missing.map((bot) => (
              <CheckRow
                key={bot.id}
                icon={<span className="size-7 rounded-full border border-dashed" />}
                name={bot.id}
                description={<T>This bot is gone, or cannot be read</T>}
                checked={has(bot.id)}
                onChange={(checked) => toggle(bot, checked)}
              />
            ))}
            <div className="mt-2 border-t pt-2">
              <CheckRow
                icon={<MessageSquareIcon aria-hidden className="size-4.5 text-muted-foreground" />}
                name={gt`Threads without a bot`}
                checked={draft.withoutBot}
                onChange={(withoutBot) => setDraft((current) => ({ ...current, withoutBot }))}
              />
            </div>
          </div>
        )}
      </DialogPanel>
      <DialogFooter variant="bare" className="sm:flex-nowrap sm:items-center">
        <div role="status" className="min-w-0 flex-1 text-sm max-sm:order-last">
          {failure !== null ? (
            <span className="text-destructive-foreground">{failure}</span>
          ) : draft.everyone ? null : (
            <span className="text-muted-foreground">
              {gt`${plural({ count }, { one: part`${{ count }} bot chosen`, other: part`${{ count }} bots chosen` })}`}
            </span>
          )}
        </div>
        <Button variant="ghost" onClick={props.onClose}>
          <T>Cancel</T>
        </Button>
        <Button disabled={saving} aria-busy={saving} onClick={() => void save()}>
          <T>Save</T>
        </Button>
      </DialogFooter>
    </>
  );
}

/** Choosing who gets a server, from its page and from Settings. */
export function useServerAccessDialog(environmentId: EnvironmentId) {
  const { bots, loaded } = useBotsOf(environmentId);
  const [open, setOpen] = useState<{
    readonly server: string;
    readonly name: string;
    readonly access: McpServerAccess | undefined;
  } | null>(null);
  const close = () => setOpen(null);
  return {
    /** Null until the bots are there: a choice made without them would leave them out. */
    choose: loaded
      ? (server: string, name: string, access: McpServerAccess | undefined) =>
          setOpen({ server, name, access })
      : null,
    dialog: (
      <Dialog
        open={open !== null}
        onOpenChange={(next) => {
          if (!next) close();
        }}
      >
        <DialogPopup>
          {open === null ? null : (
            <ServerAccessForm
              key={open.server}
              environmentId={environmentId}
              {...open}
              bots={bots}
              onClose={close}
            />
          )}
        </DialogPopup>
      </Dialog>
    ),
  };
}
