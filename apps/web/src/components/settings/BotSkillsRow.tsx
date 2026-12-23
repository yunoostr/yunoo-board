import { thrownErrorMessage } from "@yunoo/client-runtime/errors";
import { squashAtomCommandFailure } from "@yunoo/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  BOT_SKILL_ORIGINS,
  BotSkillName,
  type Bot,
  type BotSkill,
  type BotSkillOrigin,
  type EnvironmentId,
} from "@yunoo/contracts";
import { useAtomValue } from "@effect/atom-react";
import { useGT, useMessages } from "gt-react";
import { FolderInputIcon, PlusIcon, XIcon } from "lucide-react";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useState } from "react";

import { isElectron } from "~/env";
import { ensureLocalApi } from "~/localApi";
import { botEnvironment, useBotSkills } from "~/state/bots";
import { useEnvironmentScope } from "~/state/session";
import { serverEnvironment } from "~/state/server";
import { shellEnvironment } from "~/state/shell";
import { useAtomCommand } from "~/state/use-atom-command";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { BotFieldError, type BotSave } from "./BotFieldError";
import { SettingsRow } from "./settingsLayout";

const decodeSkillName = Schema.decodeOption(BotSkillName);

/** A newer server may send an origin this client does not know: the skill goes where its `source` does. */
const originOf = (skill: BotSkill): BotSkillOrigin =>
  BOT_SKILL_ORIGINS.find((origin) => origin === skill.origin) ?? skill.source;

const skillKey = (skill: BotSkill) => `${skill.source}:${skill.name}`;

type RightPane = "detail" | "new" | "import";

function AddSkillDialog(props: {
  environmentId: EnvironmentId;
  bot: Bot;
  save: BotSave;
  onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { bot } = props;
  const skills = useBotSkills(props.environmentId, bot.id);
  const createSkill = useAtomCommand(botEnvironment.createSkill, { reportFailure: false });
  const importSkill = useAtomCommand(botEnvironment.importSkill, { reportFailure: false });
  const openInEditor = useAtomCommand(shellEnvironment.openInEditor, { reportFailure: false });
  const serverConfig = useAtomValue(serverEnvironment.configValueAtom(props.environmentId));
  const canOperate = useEnvironmentScope(props.environmentId, AuthOrchestrationOperateScope);
  const [pane, setPane] = useState<RightPane>("detail");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [folder, setFolder] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const list = skills.data ?? [];
  const selected = list.find((skill) => skillKey(skill) === selectedKey) ?? list[0] ?? null;
  const labels: Record<BotSkillOrigin, string> = {
    bot: gt`Bot`,
    agents: gt`Shared agents`,
    claude: gt`Claude Code`,
    plugin: gt`Claude Code`,
    codex: gt`Codex`,
    omp: gt`Oh My Pi`,
    project: gt`Project`,
  };

  const toggle = async (skill: BotSkill, enabled: boolean) => {
    setError(
      await props.save(enabled ? { addSkills: [skill.name] } : { removeSkills: [skill.name] }),
    );
  };

  const choose = (pane: RightPane) => {
    setPane(pane);
    setError(null);
  };

  const submit = async () => {
    if (pane === "new" && Option.isNone(parsedName)) return;
    setPending(true);
    setError(null);
    const result =
      pane === "new"
        ? await createSkill({
            environmentId: props.environmentId,
            input: {
              id: bot.id,
              name: Option.getOrThrow(parsedName),
              description: description.trim(),
            },
          })
        : await importSkill({
            environmentId: props.environmentId,
            input: { id: bot.id, folder: folder.trim() },
          });
    setPending(false);
    if (result._tag !== "Success") {
      setError(
        thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`Could not add the skill.`,
      );
      return;
    }
    const skill = result.value;
    setSelectedKey(skillKey(skill));
    setPane("detail");
    setName("");
    setDescription("");
    setFolder("");
    const editor = serverConfig?.availableEditors.find((candidate) => candidate !== "file-manager");
    if (pane === "new" && isElectron && canOperate && editor !== undefined) {
      void openInEditor({
        environmentId: props.environmentId,
        input: { cwd: skill.path, editor },
      });
    }
  };

  const parsedName = decodeSkillName(name.trim());
  const nameValid = pane !== "new" || Option.isSome(parsedName);

  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogPopup className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{gt`Add skill`}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="grid min-h-80 gap-4 sm:grid-cols-[16rem_minmax(0,1fr)]">
            <div className="flex min-w-0 flex-col gap-2">
              <div className="flex gap-1.5">
                <Button size="xs" variant="outline" onClick={() => choose("new")}>
                  <PlusIcon />
                  {gt`New skill`}
                </Button>
                <Button size="xs" variant="outline" onClick={() => choose("import")}>
                  <FolderInputIcon />
                  {gt`Import folder`}
                </Button>
              </div>
              {skills.data === null ? (
                <p className="text-sm text-muted-foreground">{skills.error ?? gt`Loading…`}</p>
              ) : (
                BOT_SKILL_ORIGINS.map((source) => {
                  const inSource = list.filter((skill) => originOf(skill) === source);
                  return (
                    <section key={source} aria-label={labels[source]}>
                      <h3 className="px-1 pb-1 text-xs font-medium text-muted-foreground">
                        {labels[source]}
                      </h3>
                      {inSource.length === 0 ? (
                        <p className="px-1 pb-2 text-xs text-muted-foreground">{gt`No skills`}</p>
                      ) : (
                        <ul className="flex flex-col gap-px pb-2">
                          {inSource.map((skill) => (
                            <li
                              key={skillKey(skill)}
                              className={cn(
                                "flex items-center gap-2 rounded-md px-1 py-0.5 hover:bg-accent",
                                pane === "detail" &&
                                  selected !== null &&
                                  skillKey(skill) === skillKey(selected) &&
                                  "bg-accent",
                              )}
                            >
                              <Checkbox
                                aria-label={skill.name}
                                checked={bot.skills.includes(skill.name)}
                                onCheckedChange={(next) => void toggle(skill, next === true)}
                              />
                              <button
                                type="button"
                                className="min-w-0 flex-1 truncate text-start text-sm"
                                onClick={() => {
                                  setSelectedKey(skillKey(skill));
                                  choose("detail");
                                }}
                              >
                                {skill.name}
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </section>
                  );
                })
              )}
            </div>
            <div className="flex min-w-0 flex-col gap-2 border-t pt-4 sm:border-s sm:border-t-0 sm:ps-4 sm:pt-0">
              {pane === "detail" ? (
                selected === null ? (
                  <p className="text-sm text-muted-foreground">{gt`Pick a skill to see it here.`}</p>
                ) : (
                  <>
                    <h3 className="text-base font-semibold">{selected.name}</h3>
                    <p className="text-sm">
                      {selected.description === "" ? gt`No description.` : selected.description}
                    </p>
                    <p className="break-all font-mono text-xs text-muted-foreground">
                      {selected.path}
                    </p>
                  </>
                )
              ) : (
                <form
                  className="flex flex-col gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void submit();
                  }}
                >
                  {pane === "new" ? (
                    <>
                      <h3 className="text-base font-semibold">{gt`New skill`}</h3>
                      <p className="text-sm text-muted-foreground">
                        {gt`Creates skills/<name>/SKILL.md in the bot's folder and turns it on.`}
                      </p>
                      <Input
                        autoFocus
                        aria-label={gt`Name`}
                        placeholder={gt`code-review`}
                        value={name}
                        onChange={(event) => setName(event.target.value)}
                      />
                      <Input
                        aria-label={gt`Description`}
                        placeholder={gt`What the skill does and when to use it`}
                        value={description}
                        onChange={(event) => setDescription(event.target.value)}
                      />
                      {nameValid ? null : (
                        <span className="text-xs text-muted-foreground">
                          {gt`Use lowercase letters, digits and dashes.`}
                        </span>
                      )}
                    </>
                  ) : (
                    <>
                      <h3 className="text-base font-semibold">{gt`Import folder`}</h3>
                      <p className="text-sm text-muted-foreground">
                        {gt`Copies a skill folder that holds a SKILL.md into the bot's skills and turns it on.`}
                      </p>
                      <div className="flex gap-2">
                        <Input
                          autoFocus
                          aria-label={gt`Folder`}
                          placeholder={gt`Absolute path of the skill folder`}
                          value={folder}
                          onChange={(event) => setFolder(event.target.value)}
                        />
                        {isElectron ? (
                          <Button
                            type="button"
                            variant="outline"
                            onClick={() =>
                              void ensureLocalApi()
                                .dialogs.pickFolder()
                                .then((picked) => picked !== null && setFolder(picked))
                            }
                          >
                            {gt`Browse`}
                          </Button>
                        ) : null}
                      </div>
                    </>
                  )}
                  <div className="flex justify-end gap-2">
                    <Button type="button" variant="outline" onClick={() => choose("detail")}>
                      {gt`Cancel`}
                    </Button>
                    <Button
                      type="submit"
                      disabled={
                        pending ||
                        (pane === "new" ? name.trim() === "" || !nameValid : folder.trim() === "")
                      }
                    >
                      {pane === "new" ? gt`Create` : gt`Import`}
                    </Button>
                  </div>
                </form>
              )}
              <BotFieldError message={error} />
            </div>
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button onClick={props.onClose}>{gt`Done`}</Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

export function BotSkillsRow(props: { environmentId: EnvironmentId; bot: Bot; save: BotSave }) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <SettingsRow
      title={gt`Skills`}
      description={gt`What the bot knows how to do. Changes save right away.`}
      status={<BotFieldError message={error} />}
      control={
        <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
          <PlusIcon />
          {gt`Add skill`}
        </Button>
      }
    >
      {props.bot.skills.length === 0 ? null : (
        <ul className="my-2 flex flex-wrap gap-1.5">
          {props.bot.skills.map((skill) => (
            <li
              key={skill}
              className="flex items-center gap-1 rounded-md border bg-muted/40 py-0.5 ps-2 pe-0.5 text-xs"
            >
              {skill}
              <button
                type="button"
                aria-label={gt`Remove ${{ name: skill }}`}
                className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                onClick={async () => setError(await props.save({ removeSkills: [skill] }))}
              >
                <XIcon className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {open ? (
        <AddSkillDialog
          environmentId={props.environmentId}
          bot={props.bot}
          save={props.save}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </SettingsRow>
  );
}
