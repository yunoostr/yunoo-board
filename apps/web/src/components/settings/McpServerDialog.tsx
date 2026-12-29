import {
  suggestMcpServerName,
  type AgentMcpServer,
  type EnvironmentId,
  type McpServerConfig,
  type ServerSettings,
} from "@yunoo/contracts";
import { holdsHidden, HIDDEN } from "@yunoo/shared/shownMcpServer";
import { T, useGT, useMessages, Var } from "gt-react";
import { CheckIcon, ChevronRightIcon, PlusIcon, XIcon } from "lucide-react";
import { type ReactNode, useId, useRef, useState } from "react";

import { formatEnvironmentQueryError } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../ui/collapsible";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Spinner } from "../ui/spinner";
import { Textarea } from "../ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "../ui/toggle-group";
import { toastManager } from "../ui/toast";
import {
  configOf,
  draftOf,
  draftProblem,
  isSameTransport,
  keepsSavedValue,
  newVariableDraft,
  transportOf,
  type McpServerDraft,
  type McpServerDraftProblem,
  type McpVariableDraft,
} from "./mcpServerForm.logic";
import {
  mcpServerAnswered,
  useMcpServerAccessKnown,
  useMcpServerTry,
  useMcpServerTryText,
} from "./useMcpServerTry";

type Mode =
  | { readonly kind: "add" }
  | { readonly kind: "edit"; readonly name: string; readonly config: McpServerConfig }
  | { readonly kind: "import"; readonly name: string; readonly server: AgentMcpServer };

const ADD: Mode = { kind: "add" };

interface McpServerDialogOptions {
  readonly environmentId: EnvironmentId;
  /** The environment's servers. */
  readonly configs: Readonly<Record<string, McpServerConfig>>;
  /** Who gets a server added here: from the Atelier, nobody until the owner chooses. */
  readonly addedFor: "everyone" | "no-one";
  /** The bots chosen for names no server has now: one added for everyone under such a name gets them. */
  readonly keptAccess?: ServerSettings["keptMcpServerAccess"] | undefined;
  /** After a server is added, by hand or from an agent's config. */
  readonly onAdded?: (name: string, config: McpServerConfig) => void;
}

/** Adding, editing and importing an environment's MCP servers, in Settings and in the Atelier. */
export function useMcpServerDialog(options: McpServerDialogOptions) {
  const [session, setSession] = useState<{ readonly mode: Mode; readonly id: number } | null>(null);
  // Never reset, so a save that finishes late can't match a dialog opened after it.
  const sessions = useRef(0);
  const open = (mode: Mode) => setSession({ mode, id: ++sessions.current });
  const dialog = (
    <Dialog
      open={session !== null}
      onOpenChange={(next) => {
        if (!next) setSession(null);
      }}
    >
      <DialogPopup className="max-w-xl">
        {session === null ? null : (
          <McpServerForm
            key={session.id}
            mode={session.mode}
            {...options}
            // A save that finishes after this dialog was replaced leaves the new one open.
            onClose={() => setSession((current) => (current?.id === session.id ? null : current))}
          />
        )}
      </DialogPopup>
    </Dialog>
  );
  return {
    add: () => open({ kind: "add" }),
    edit: (name: string, config: McpServerConfig) => open({ kind: "edit", name, config }),
    importServer: (server: AgentMcpServer, name: string) => open({ kind: "import", name, server }),
    dialog,
  };
}

/** Adding a server by hand, for a page that shows it while it is mounted. */
export function AddMcpServerDialog(
  props: McpServerDialogOptions & { readonly onClose: () => void },
) {
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogPopup className="max-w-xl">
        <McpServerForm mode={ADD} {...props} />
      </DialogPopup>
    </Dialog>
  );
}

/** The name a server shows: the one it was given, else its key. */
export const mcpServerLabel = (name: string, config: McpServerConfig | undefined) =>
  config?.label ?? name;

function initialDraft(mode: Mode): McpServerDraft {
  switch (mode.kind) {
    case "add":
      return draftOf("");
    case "edit":
      return draftOf(mcpServerLabel(mode.name, mode.config), mode.config.transport);
    case "import":
      return draftOf(mode.name, mode.server.transport);
  }
}

function McpServerForm({
  mode,
  environmentId,
  configs,
  addedFor,
  keptAccess = {},
  onAdded,
  onClose,
}: McpServerDialogOptions & {
  readonly mode: Mode;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const formId = useId();
  const save = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const signOut = useAtomCommand(serverEnvironment.mcpGatewaySignOut, { reportFailure: false });
  const [draft, setDraft] = useState(() => initialDraft(mode));
  const [attempted, setAttempted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [moreOpen, setMoreOpen] = useState(draft.variables.length > 0 || draft.oauth.manual);
  const canTry = useMcpServerAccessKnown(environmentId);
  const trial = useMcpServerTry(environmentId);
  const tryText = useMcpServerTryText();
  const editing = mode.kind === "edit" ? mode : undefined;
  const taken = new Set(
    Object.entries(configs).flatMap(([name, config]) =>
      name === editing?.name ? [] : [mcpServerLabel(name, config)],
    ),
  );
  const serverName =
    editing?.name ?? suggestMcpServerName(draft.name.trim(), new Set(Object.keys(configs)));
  const saved = editing?.config.transport;
  const forChosenBots =
    editing === undefined
      ? addedFor === "everyone" && Object.hasOwn(keptAccess, serverName)
      : editing.config.access !== undefined;
  const found = draftProblem(draft, taken, saved);
  const problem = attempted ? found : undefined;
  const transport = transportOf(draft, serverName);
  // What is saved already needs no try to be saved again, as when only its name changes.
  const tryFirst =
    canTry &&
    !mcpServerAnswered(trial.state) &&
    (saved === undefined || !isSameTransport(transport, saved));
  const trying = trial.state.phase === "trying";
  const failed =
    trial.state.phase === "refused" ||
    (trial.state.phase === "done" && !mcpServerAnswered(trial.state));

  const update = (patch: Partial<McpServerDraft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    // A try is worth something for what was tried only; its name is no part of that.
    if (Object.keys(patch).some((field) => field !== "name")) trial.reset();
  };
  const updateVariable = (id: number, patch: Partial<McpVariableDraft>) =>
    update({
      variables: draft.variables.map((variable) =>
        variable.id === id ? { ...variable, ...patch } : variable,
      ),
    });

  const submit = () => {
    setAttempted(true);
    if (found !== undefined || trying || saving) return;
    if (tryFirst) {
      setFailure(null);
      void trial.run({ ...(editing === undefined ? {} : { server: editing.name }), transport });
    } else {
      void write();
    }
  };
  const write = async () => {
    setAttempted(true);
    if (found !== undefined || saving) return;
    const name = serverName;
    const config: McpServerConfig = {
      ...configOf(draft, name, editing?.config),
      ...(editing === undefined && addedFor === "no-one"
        ? { access: { bots: [], withoutBot: false } }
        : {}),
    };
    setSaving(true);
    setFailure(null);
    // yunoo's sign-in belongs to the server's address: a new one would strand the old grant, out of
    // reach of Sign out and Remove, and moving back would revive it. So it goes first.
    const moved =
      saved?.type === "http" &&
      (config.transport.type !== "http" || config.transport.url !== saved.url);
    const signedOut = moved ? await signOut({ environmentId, input: { server: name } }) : undefined;
    const result =
      signedOut?._tag === "Failure"
        ? signedOut
        : await save({
            environmentId,
            input: { patch: { mcpServers: { [name]: config } } },
          });
    setSaving(false);
    if (result._tag === "Failure") {
      setFailure(formatEnvironmentQueryError(result.cause, m));
      return;
    }
    onClose();
    if (mode.kind !== "edit") onAdded?.(name, config);
    toastManager.add({
      type: "success",
      title:
        editing === undefined
          ? gt`Added ${{ server: draft.name.trim() }}`
          : gt`Saved ${{ server: draft.name.trim() }}`,
    });
  };

  const http = draft.kind === "http";
  const problemInMore =
    problem?.field === "variable" ||
    problem?.field === "clientId" ||
    problem?.field === "issuer" ||
    problem?.field === "tokenEndpoint";
  const holdsSaved = editing !== undefined && holdsHidden(transport);
  const variables = (
    <div className="grid gap-2">
      <div className="flex items-center justify-between gap-2">
        <Label render={<span />}>{http ? <T>Headers</T> : <T>Environment variables</T>}</Label>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => update({ variables: [...draft.variables, newVariableDraft()] })}
        >
          <PlusIcon aria-hidden />
          {http ? <T>Add header</T> : <T>Add variable</T>}
        </Button>
      </div>
      {draft.variables.map((variable) => (
        <VariableRow
          key={variable.id}
          variable={variable}
          http={http}
          problem={
            problem?.field === "variable" && problem.id === variable.id ? problem : undefined
          }
          onChange={(patch) => updateVariable(variable.id, patch)}
          onRemove={() =>
            update({ variables: draft.variables.filter(({ id }) => id !== variable.id) })
          }
        />
      ))}
      <p className="text-xs text-muted-foreground">
        <T>
          Write <code>{"${NAME}"}</code> to read a value from the environment's variables instead of
          saving it here.
        </T>
      </p>
    </div>
  );
  const registration = (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Label render={<span />}>
          <T>Client registration</T>
        </Label>
        <ToggleGroup
          aria-label={gt`Client registration`}
          value={[draft.oauth.manual ? "manual" : "automatic"]}
          onValueChange={(values) => {
            const choice = values[0];
            if (choice === "automatic" || choice === "manual") {
              update({ oauth: { ...draft.oauth, manual: choice === "manual" } });
            }
          }}
        >
          <ToggleGroupItem value="automatic">
            <T>Automatic</T>
          </ToggleGroupItem>
          <ToggleGroupItem value="manual">
            <T>Manual</T>
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
      <p className="text-xs text-muted-foreground">
        {draft.oauth.manual ? (
          <T>
            Use a client you registered with the server, for servers such as Google's that don't let
            Yunoo register one.
          </T>
        ) : (
          <T>Yunoo registers a client itself when the server signs in with OAuth and allows it.</T>
        )}
      </p>
      {draft.oauth.manual ? (
        <>
          <Field
            label={<T>Client ID</T>}
            problem={problem?.field === "clientId" ? problem : undefined}
          >
            <Input
              value={draft.oauth.clientId}
              autoComplete="off"
              spellCheck={false}
              aria-invalid={problem?.field === "clientId"}
              onChange={(event) =>
                update({ oauth: { ...draft.oauth, clientId: event.target.value } })
              }
            />
          </Field>
          <Field label={<T>Client secret</T>}>
            <Input
              type="password"
              value={draft.oauth.clientSecret}
              autoComplete="off"
              spellCheck={false}
              placeholder={
                draft.oauth.secretSaved
                  ? gt`Saved. Type to replace it.`
                  : gt`Only if the client has one`
              }
              onChange={(event) =>
                update({ oauth: { ...draft.oauth, clientSecret: event.target.value } })
              }
            />
          </Field>
          <Field
            label={<T>Issuer, if not the server's own</T>}
            problem={problem?.field === "issuer" ? problem : undefined}
          >
            <Input
              value={draft.oauth.issuer}
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              placeholder="https://"
              aria-invalid={problem?.field === "issuer"}
              onChange={(event) =>
                update({ oauth: { ...draft.oauth, issuer: event.target.value } })
              }
            />
          </Field>
          <Field
            label={<T>Token endpoint, if not on the issuer's address</T>}
            problem={problem?.field === "tokenEndpoint" ? problem : undefined}
          >
            <Input
              value={draft.oauth.tokenEndpoint}
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              placeholder="https://"
              aria-invalid={problem?.field === "tokenEndpoint"}
              onChange={(event) =>
                update({ oauth: { ...draft.oauth, tokenEndpoint: event.target.value } })
              }
            />
          </Field>
        </>
      ) : null}
    </div>
  );
  const status = saving
    ? null
    : failure !== null
      ? { tone: "error" as const, text: failure }
      : trial.state.phase === "refused"
        ? { tone: "error" as const, text: trial.state.message }
        : trial.state.phase === "done"
          ? {
              tone: failed ? ("error" as const) : ("ok" as const),
              text: tryText(trial.state.result, draft.kind),
            }
          : null;
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {mode.kind === "add"
            ? gt`Add a server by hand`
            : mode.kind === "edit"
              ? gt`Edit ${{ server: mcpServerLabel(mode.name, mode.config) }}`
              : gt`Add ${{ server: mode.name }} to Yunoo`}
        </DialogTitle>
        <DialogDescription>
          {forChosenBots ? (
            <T>Only the bots you chose get it.</T>
          ) : mode.kind === "import" ? (
            <T>Every agent gets it from Yunoo. The agent's own config stays as it is.</T>
          ) : mode.kind === "add" ? (
            <T>For a tool outside Composio: yours, or a colleague’s.</T>
          ) : (
            <T>Every agent in this environment gets it.</T>
          )}
        </DialogDescription>
      </DialogHeader>
      <DialogPanel>
        <form
          id={formId}
          className="grid gap-4"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <Field label={<T>Name</T>} problem={problem?.field === "name" ? problem : undefined}>
            <Input
              value={draft.name}
              autoComplete="off"
              spellCheck={false}
              aria-invalid={problem?.field === "name"}
              onChange={(event) => update({ name: event.target.value })}
            />
          </Field>
          <Field
            label={http ? <T>Address</T> : <T>Command</T>}
            problem={problem?.field === "url" || problem?.field === "command" ? problem : undefined}
            trailing={
              mode.kind === "add" ? (
                <ToggleGroup
                  aria-label={gt`How Yunoo reaches it`}
                  value={[draft.kind]}
                  onValueChange={(values) => {
                    const kind = values[0];
                    if (kind === "stdio" || kind === "http") update({ kind });
                  }}
                >
                  <ToggleGroupItem value="http">
                    <T>Address</T>
                  </ToggleGroupItem>
                  <ToggleGroupItem value="stdio">
                    <T>Command</T>
                  </ToggleGroupItem>
                </ToggleGroup>
              ) : undefined
            }
          >
            {http ? (
              <Input
                key="url"
                font="mono"
                value={draft.url}
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                placeholder="https://"
                aria-label={gt`Address`}
                aria-invalid={problem?.field === "url"}
                onChange={(event) => update({ url: event.target.value })}
              />
            ) : (
              <Input
                key="command"
                font="mono"
                value={draft.command}
                autoComplete="off"
                spellCheck={false}
                placeholder="npx"
                aria-label={gt`Command`}
                aria-invalid={problem?.field === "command"}
                onChange={(event) => update({ command: event.target.value })}
              />
            )}
          </Field>
          {http ? (
            <Field label={<T>Key, if it asks for one</T>}>
              <span className="flex items-center gap-2">
                <Input
                  className="min-w-0 flex-1"
                  type="password"
                  value={draft.key.value}
                  autoComplete="off"
                  spellCheck={false}
                  aria-label={gt`Key, if it asks for one`}
                  placeholder={
                    draft.key.savedAs === undefined ? undefined : gt`Saved. Type to replace it.`
                  }
                  onChange={(event) => update({ key: { ...draft.key, value: event.target.value } })}
                />
                {draft.key.savedAs === undefined ? null : (
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost-destructive"
                    aria-label={gt`Remove the saved key`}
                    onClick={() => update({ key: { value: "" } })}
                  >
                    <XIcon aria-hidden />
                  </Button>
                )}
              </span>
            </Field>
          ) : (
            <>
              <Field
                label={<T>Arguments, one per line</T>}
                problem={problem?.field === "args" ? problem : undefined}
              >
                <Textarea
                  value={draft.args}
                  rows={3}
                  spellCheck={false}
                  aria-label={gt`Arguments, one per line`}
                  aria-invalid={problem?.field === "args"}
                  onChange={(event) => update({ args: event.target.value })}
                />
              </Field>
              {variables}
            </>
          )}
          {http ? (
            <Collapsible
              open={moreOpen || problemInMore}
              onOpenChange={(open) => setMoreOpen(open)}
            >
              <CollapsibleTrigger className="group flex items-center gap-1.5 rounded-md text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
                <ChevronRightIcon
                  aria-hidden
                  className="size-4 transition-transform group-data-[panel-open]:rotate-90 motion-reduce:transition-none"
                />
                <T>More options</T>
              </CollapsibleTrigger>
              <CollapsiblePanel>
                <div className="grid gap-4 pt-4">
                  {variables}
                  {registration}
                </div>
              </CollapsiblePanel>
            </Collapsible>
          ) : null}
          {holdsSaved ? (
            <p className="text-xs text-muted-foreground">
              <T>
                <Var>{HIDDEN}</Var> hides what is saved and may hold a key. Leave it to keep it, or
                write the whole again.
              </T>
            </p>
          ) : null}
          {mode.kind === "import" && mode.server.dropped.length > 0 ? (
            <p className="text-xs text-muted-foreground">
              {gt`Yunoo doesn't keep these settings: ${{ settings: mode.server.dropped.join(", ") }}.`}
            </p>
          ) : null}
        </form>
      </DialogPanel>
      <DialogFooter variant="bare" className="sm:min-h-16 sm:flex-nowrap sm:items-center">
        <div
          role="status"
          className="flex min-w-0 flex-1 items-start gap-2 text-sm max-sm:order-last"
        >
          {status === null ? (
            trying && !http ? (
              <span className="text-muted-foreground">
                <T>The command runs on the computer, for this try only.</T>
              </span>
            ) : null
          ) : status.tone === "ok" ? (
            <>
              <CheckIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
              <span className="text-muted-foreground">{status.text}</span>
            </>
          ) : (
            <span className="wrap-anywhere text-destructive-foreground">{status.text}</span>
          )}
        </div>
        <Button variant="ghost" onClick={onClose}>
          <T>Cancel</T>
        </Button>
        {failed && tryFirst ? (
          <Button variant="outline" disabled={saving} onClick={() => void write()}>
            {editing === undefined ? <T>Add anyway</T> : <T>Save anyway</T>}
          </Button>
        ) : null}
        <Button
          type="submit"
          form={formId}
          disabled={saving || trying}
          aria-busy={saving || trying}
        >
          {trying || saving ? <Spinner size="sm" /> : null}
          {tryFirst ? (
            failed ? (
              <T>Try again</T>
            ) : (
              <T context="try a server before adding it">Try</T>
            )
          ) : editing === undefined ? (
            <T>Add</T>
          ) : (
            <T>Save</T>
          )}
        </Button>
      </DialogFooter>
    </>
  );
}

function Field({
  label,
  trailing,
  problem,
  children,
}: {
  readonly label: ReactNode;
  /** A control at the end of the label's line. The field then names itself. */
  readonly trailing?: ReactNode;
  readonly problem?: McpServerDraftProblem | undefined;
  readonly children: ReactNode;
}) {
  const problemText = problem === undefined ? null : <ProblemText problem={problem} />;
  return trailing === undefined ? (
    <label className="grid gap-1.5 text-sm">
      <span className="font-medium">{label}</span>
      {children}
      {problemText}
    </label>
  ) : (
    <div className="grid gap-1.5 text-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium">{label}</span>
        {trailing}
      </div>
      {children}
      {problemText}
    </div>
  );
}

function ProblemText({ problem }: { readonly problem: McpServerDraftProblem }) {
  const hidden = <T>Part of this is hidden. Write the whole again.</T>;
  const message = (() => {
    switch (problem.field) {
      case "name":
        return problem.reason === "taken" ? (
          <T>Yunoo already has a server with this name.</T>
        ) : problem.reason === "long" ? (
          <T>This name is too long.</T>
        ) : (
          <T>Enter a name.</T>
        );
      case "args":
        return hidden;
      case "command":
        return problem.reason === "hidden" ? (
          hidden
        ) : (
          <T>Enter the command that starts the server.</T>
        );
      case "url":
        return problem.reason === "hidden" ? (
          hidden
        ) : problem.reason === "missing" ? (
          <T>Enter the server's URL.</T>
        ) : (
          <T>Enter an http:// or https:// URL.</T>
        );
      case "clientId":
        return <T>Enter the client ID you registered.</T>;
      case "issuer":
      case "tokenEndpoint":
        return problem.reason === "hidden" ? hidden : <T>Enter an http:// or https:// URL.</T>;
      case "variable":
        return problem.reason === "name" ? (
          <T>Give it a name without spaces.</T>
        ) : problem.reason === "duplicate" ? (
          <T>This name is already used above.</T>
        ) : (
          <T>Enter a value, or remove it.</T>
        );
    }
  })();
  return (
    <span role="alert" className="text-xs text-destructive-foreground">
      {message}
    </span>
  );
}

function VariableRow({
  variable,
  http,
  problem,
  onChange,
  onRemove,
}: {
  readonly variable: McpVariableDraft;
  readonly http: boolean;
  readonly problem: McpServerDraftProblem | undefined;
  readonly onChange: (patch: Partial<McpVariableDraft>) => void;
  readonly onRemove: () => void;
}) {
  const gt = useGT();
  const saved = keepsSavedValue(variable);
  return (
    <div className="grid gap-1">
      <div className="flex min-w-0 flex-wrap items-center gap-2 sm:flex-nowrap">
        <Input
          size="sm"
          className="sm:w-44 sm:shrink-0"
          value={variable.name}
          autoComplete="off"
          spellCheck={false}
          // oxlint-disable-next-line yunoo/no-untranslated-copy -- example names, which stay English
          placeholder={http ? "Authorization" : "API_KEY"}
          aria-label={http ? gt`Header name` : gt`Variable name`}
          aria-invalid={problem?.reason === "name" || problem?.reason === "duplicate"}
          onChange={(event) => onChange({ name: event.target.value })}
        />
        <Input
          size="sm"
          className="min-w-0 flex-1"
          type={variable.sensitive ? "password" : "text"}
          value={variable.value}
          autoComplete="off"
          spellCheck={false}
          placeholder={saved ? gt`Saved. Type to replace it.` : gt`Value`}
          aria-label={
            http
              ? gt`Value of header ${{ name: variable.name }}`
              : gt`Value of ${{ name: variable.name }}`
          }
          aria-invalid={problem?.reason === "value"}
          onChange={(event) => onChange({ value: event.target.value })}
        />
        <label className="flex shrink-0 items-center gap-2 text-sm">
          <Checkbox
            checked={variable.sensitive}
            // A saved secret becomes plain text only once its value is typed again.
            disabled={saved}
            onCheckedChange={(checked) => onChange({ sensitive: checked })}
          />
          <T>Secret</T>
        </label>
        <Button
          type="button"
          size="icon-sm"
          variant="ghost-destructive"
          aria-label={http ? gt`Remove header` : gt`Remove variable`}
          onClick={onRemove}
        >
          <XIcon aria-hidden />
        </Button>
      </div>
      {problem === undefined ? null : <ProblemText problem={problem} />}
    </div>
  );
}
