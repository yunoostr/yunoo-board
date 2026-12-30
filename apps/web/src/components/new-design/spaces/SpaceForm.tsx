import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import {
  type ListedSpace,
  sameSpace,
  type SpaceRef,
  spaceRefOf,
  spaceRefOfBot,
} from "@yunoo/client-runtime/state/open-space";
import { nameToCopy } from "@yunoo/client-runtime/state/shared-spaces";
import {
  type AtomCommandResult,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import {
  type EnvironmentId,
  SPACE_COLORS,
  SPACE_ICONS,
  SpaceRejectedError,
} from "@yunoo/contracts";
import * as Schema from "effect/Schema";
import { useGT } from "gt-react";
import { ImageIcon } from "lucide-react";
import { type RefObject, useId, useRef, useState } from "react";

import { cn } from "~/lib/utils";
import { useSidebarBots } from "~/state/bots";
import { useEnvironments } from "~/state/environments";
import {
  readSpaceView,
  spaceEnvironment,
  useEditableSpaceServers,
  useSpaceView,
  whenSpaceListed,
} from "~/state/spaces";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../../ui/button";
import { Dialog, DialogPopup } from "../../ui/dialog";
import { SharedTooltipTrigger } from "../../ui/shared-tooltip";
import { FlatFace } from "../FlatFace";
import { SpaceIcon, spaceGlyph, spaceLetter, SpaceMark, SpacePicture } from "./SpaceIcon";
import { SpaceImageSteps } from "./SpaceImageSteps";
import { type SpaceForm, useSpaceFormStore } from "./spaceFormStore";
import { useAddBotsToSpace, useSpaceOutcome } from "./useSpaceActions";
import { useSpaceNavigation } from "./useSpaceNavigation";

/** The value of the choice without an icon, which no icon is named. */
const LETTER = "";

const isSpaceRejected = Schema.is(SpaceRejectedError);

function useColorNames(): Readonly<Record<(typeof SPACE_COLORS)[number], string>> {
  const gt = useGT();
  return {
    "#c8643c": gt({ context: "a color" })`Clay`,
    "#a8842c": gt({ context: "a color" })`Ochre`,
    "#4f7d4a": gt({ context: "a color" })`Green`,
    "#2f8078": gt({ context: "a color" })`Lagoon`,
    "#3f6f8f": gt({ context: "a color" })`Blue`,
    "#5a5fb0": gt({ context: "a color" })`Indigo`,
    "#86569c": gt({ context: "a color" })`Purple`,
    "#b04c72": gt({ context: "a color" })`Pink`,
    "#6b6b6b": gt({ context: "a color" })`Gray`,
  };
}

function useIconNames(): Readonly<Record<(typeof SPACE_ICONS)[number], string>> {
  const gt = useGT();
  return {
    house: gt({ context: "an icon to choose" })`House`,
    briefcase: gt({ context: "an icon to choose" })`Briefcase`,
    book: gt({ context: "an icon to choose" })`Book`,
    sprout: gt({ context: "an icon to choose" })`Sprout`,
    camera: gt({ context: "an icon to choose" })`Camera`,
    graduation: gt({ context: "an icon to choose" })`Graduation cap`,
    heart: gt({ context: "an icon to choose" })`Heart`,
    music: gt({ context: "an icon to choose" })`Music`,
    palette: gt({ context: "an icon to choose" })`Palette`,
    plane: gt({ context: "an icon to choose" })`Plane`,
  };
}

/** One color or one icon among others. */
function Swatch({ name, ...props }: Radio.Root.Props & { readonly name: string }) {
  return (
    <SharedTooltipTrigger
      render={
        <Radio.Root
          aria-label={name}
          className="grid size-8.5 shrink-0 cursor-pointer place-items-center rounded-nd-row border border-transparent text-nd-text-muted outline-none hover:text-nd-text focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-checked:border-nd-line-selected data-checked:bg-nd-selected-in-panel data-checked:text-nd-text [&>svg]:size-4"
          {...props}
        />
      }
      label={name}
    >
      {props.children}
    </SharedTooltipTrigger>
  );
}

type SpaceBot = NonNullable<Extract<SpaceForm, { kind: "new" }>["bot"]>;
const isSameBot = (a: SpaceBot, b: SpaceBot) =>
  a.environmentId === b.environmentId && a.id === b.id;
const includesBot = (bots: ReadonlyArray<SpaceBot>, bot: SpaceBot) =>
  bots.some((entry) => isSameBot(entry, bot));

/** What is wrong with the name, or null. */
function nameProblem(
  name: string,
  others: ReadonlyArray<ListedSpace>,
  optional: boolean,
): "taken" | "missing" | null {
  if (name === "") return optional ? null : "missing";
  const same = name.toLocaleLowerCase();
  return others.some((space) => space.name.trim().toLocaleLowerCase() === same) ? "taken" : null;
}

function SpaceFields({
  form,
  stepBackRef,
  onClose,
}: {
  readonly form: SpaceForm;
  readonly stepBackRef: RefObject<(() => void) | null>;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const view = useSpaceView();
  const editable = useEditableSpaceServers();
  const { environments } = useEnvironments();
  const { entries, lists } = useSidebarBots();
  const { enter } = useSpaceNavigation();
  const succeeded = useSpaceOutcome();
  const addBotsToSpace = useAddBotsToSpace();
  const colorNames = useColorNames();
  const iconNames = useIconNames();
  const create = useAtomCommand(spaceEnvironment.create, { reportFailure: false });
  const update = useAtomCommand(spaceEnvironment.update, { reportFailure: false });
  const nameRef = useRef<HTMLInputElement>(null);
  const problemId = useId();
  const botsLabelId = useId();

  // As the window opened: a change made elsewhere meanwhile does not rewrite what is typed.
  const [edited] = useState(() =>
    form.kind === "edit"
      ? (view.spaces.find((space) => sameSpace(spaceRefOf(space), form.space)) ?? null)
      : null,
  );
  /** The bots there are to choose, by server, in the order the bar shows them in. */
  const teams = editable.flatMap((environmentId) => {
    const list = lists.find((candidate) => candidate.environmentId === environmentId);
    if (list === undefined) return [];
    const { ungrouped, groups } = list.layout;
    const bots = [...ungrouped, ...groups.flatMap((group) => group.botIds)].flatMap((id) => {
      const entry = entries.find(
        (candidate) => candidate.environmentId === environmentId && candidate.bot.id === id,
      );
      return entry === undefined ? [] : [entry.bot];
    });
    return bots.length === 0 ? [] : [{ environmentId, bots }];
  });
  const isEdited = (space: SpaceRef | null) =>
    edited !== null && sameSpace(space, spaceRefOf(edited));
  const [before] = useState<ReadonlyArray<SpaceBot>>(() =>
    teams.flatMap(({ environmentId, bots }) =>
      bots.flatMap(({ id }) =>
        isEdited(spaceRefOfBot(view, environmentId, id)) ? [{ environmentId, id }] : [],
      ),
    ),
  );
  const [typed, setTyped] = useState(edited?.name ?? "");
  const [color, setColor] = useState(
    () =>
      edited?.color ??
      SPACE_COLORS.find((candidate) => !view.spaces.some((space) => space.color === candidate)) ??
      SPACE_COLORS[0],
  );
  const [icon, setIcon] = useState<string | null>(edited?.icon ?? null);
  /** The image to send; null takes away the one it has, undefined leaves it. */
  const [image, setImage] = useState<string | null>();
  const [choosingImage, setChoosingImage] = useState(false);
  const [chosen, setChosen] = useState<ReadonlyArray<SpaceBot>>(
    form.kind === "new" && form.bot !== undefined ? [form.bot] : before,
  );
  const [submitted, setSubmitted] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Two clicks can arrive before the render that `saving` causes.
  const running = useRef(false);

  /** The server whose own space this is: without a name, it has that of the server. */
  const defaultAt = edited?.parts.find((part) => view.servers.get(part)?.defaultId === edited.id);
  const hasImage = image === undefined ? edited?.image !== undefined : image !== null;
  const name = typed.trim();
  const others = view.spaces.filter((space) => !isEdited(spaceRefOf(space)));
  // Two servers can each have a space of that name: only a name one gives here has to be free.
  const problem =
    refused === name
      ? "taken"
      : name === edited?.name
        ? null
        : nameProblem(name, others, defaultAt !== undefined && editable.includes(defaultAt));
  // An empty field is only a fault once the person tried to go on without a name.
  const shownProblem = problem === "missing" && !submitted ? null : problem;
  const labelOf = (environmentId: EnvironmentId | undefined) =>
    environments.find((environment) => environment.environmentId === environmentId)?.label ?? "";
  // One that is away still holds its bots.
  const serversInSpace = new Set([
    ...chosen.map((bot) => bot.environmentId),
    ...(edited?.parts.filter((part) => !editable.includes(part)) ?? []),
  ]);

  const failed = <A, E>(result: AtomCommandResult<A, E>, title: string) => {
    const error = result._tag === "Success" ? null : squashAtomCommandFailure(result);
    if (isSpaceRejected(error) && error.reason === "name-taken") {
      // Another device took it since.
      setRefused(name);
      nameRef.current?.focus();
      return true;
    }
    return !succeeded(result, title);
  };

  /** The bots of each server that are in `bots` and not in `without`. */
  const byServer = (bots: ReadonlyArray<SpaceBot>, without: ReadonlyArray<SpaceBot>) =>
    new Map(
      editable.flatMap((environmentId) => {
        const ids = bots.flatMap((bot) =>
          bot.environmentId === environmentId && !includesBot(without, bot) ? [bot.id] : [],
        );
        return ids.length === 0 ? [] : [[environmentId, ids] as const];
      }),
    );

  const saveNew = async () => {
    const added = byServer(chosen, []);
    const open = view.open?.parts.find((part) => editable.includes(part));
    const at = [...added.keys()][0] ?? open ?? editable[0];
    if (at === undefined) return;
    const addBots = added.get(at);
    const result = await create({
      environmentId: at,
      input: {
        name,
        color,
        icon,
        ...(typeof image === "string" ? { image } : {}),
        ...(addBots === undefined ? {} : { addBots }),
      },
    });
    if (failed(result, gt`Could not create ${{ space: name }}`)) return;
    onClose();
    if (result._tag !== "Success") return;
    const made = { ...result.value, name, environmentId: at, parts: [at] };
    for (const [environmentId, ids] of added) {
      if (environmentId === at) continue;
      succeeded(
        await addBotsToSpace(made, environmentId, ids),
        gt`Could not add the bots of ${{ server: labelOf(environmentId) }}`,
      );
    }
    await whenSpaceListed(spaceRefOf(made));
    enter(spaceRefOf(made));
  };

  const saveEdited = async (opened: ListedSpace) => {
    // Its version and its servers as they are now, not as the window opened.
    const space =
      readSpaceView().spaces.find((entry) => sameSpace(spaceRefOf(entry), spaceRefOf(opened))) ??
      opened;
    const changed = {
      ...(name === opened.name ? {} : { name: name === "" ? null : name }),
      ...(color === opened.color ? {} : { color }),
      ...(icon === opened.icon ? {} : { icon }),
      ...(image === undefined || (image === null && opened.image === undefined) ? {} : { image }),
    };
    const added = byServer(chosen, before);
    const removed = byServer(before, chosen);
    // One server is told of the look; the repairs copy it to the others, now or once they are back.
    const servers = readSpaceView().servers;
    const partAt = (part: EnvironmentId) =>
      servers.get(part)?.spaces.find((entry) => entry.id === space.id);
    const reachable = space.parts.filter((part) => editable.includes(part));
    const at =
      changed.name === null
        ? defaultAt
        : (reachable.find((part) => partAt(part)?.updatedAt === space.updatedAt) ?? reachable[0]);
    const first = Object.keys(changed).length > 0 && at !== undefined ? [at] : [];
    // The version this makes wins whole, so it also says what that server has otherwise: a change
    // it missed, or the name of a server's own space from before that server was renamed.
    const held = at === undefined ? undefined : partAt(at);
    const look = {
      ...(held === undefined || nameToCopy(held.name) === nameToCopy(space.name)
        ? {}
        : { name: nameToCopy(space.name) }),
      ...(held === undefined || held.color === space.color ? {} : { color: space.color }),
      ...(held === undefined || held.icon === space.icon ? {} : { icon: space.icon }),
      ...changed,
    };
    for (const environmentId of new Set([...first, ...removed.keys(), ...added.keys()])) {
      const addBots = added.get(environmentId);
      const removeBots = removed.get(environmentId);
      const isFirst = first.includes(environmentId);
      const result = space.parts.includes(environmentId)
        ? await update({
            environmentId,
            input: {
              id: space.id,
              ...(isFirst ? look : {}),
              ...(isFirst && space.parts.length > 1 ? { after: space.updatedAt } : {}),
              ...(addBots === undefined ? {} : { addBots }),
              ...(removeBots === undefined ? {} : { removeBots }),
            },
          })
        : await addBotsToSpace(space, environmentId, addBots ?? []);
      if (failed(result, gt`Could not save ${{ space: opened.name }}`)) return;
    }
    onClose();
  };

  const submit = async () => {
    setSubmitted(true);
    if (problem !== null) {
      nameRef.current?.focus();
      return;
    }
    if (running.current) return;
    running.current = true;
    setSaving(true);
    await (edited === null ? saveNew() : saveEdited(edited));
    running.current = false;
    setSaving(false);
  };

  if (choosingImage) {
    return (
      <SpaceImageSteps
        stepBackRef={stepBackRef}
        onKeep={(kept) => {
          setImage(kept);
          setChoosingImage(false);
        }}
        onCancel={() => setChoosingImage(false)}
      />
    );
  }

  return (
    <form
      noValidate
      className="flex min-h-0 flex-col overflow-y-auto p-5 text-nd-body [scrollbar-width:none]"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <DialogPrimitive.Title className="text-base leading-5 font-semibold text-nd-text">
        {edited === null
          ? gt({ context: "title of the window that makes a space, a set of bots" })`New space`
          : gt`Edit the space`}
      </DialogPrimitive.Title>
      <div className="mt-4 flex items-center gap-3.5">
        <button
          type="button"
          aria-label={hasImage ? gt`Change the image` : gt`Add an image`}
          onClick={() => setChoosingImage(true)}
          className="group relative shrink-0 cursor-pointer rounded-2xl outline-none after:absolute after:inset-0 after:rounded-2xl focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset"
        >
          {typeof image === "string" ? (
            <SpacePicture url={image} size={56} />
          ) : edited !== null && hasImage ? (
            <SpaceIcon space={edited} size={56} />
          ) : (
            <SpaceMark space={{ name, color, icon }} size={56} />
          )}
          <span
            aria-hidden
            className="absolute inset-0 grid place-items-center rounded-2xl bg-black/50 text-white opacity-0 transition-opacity group-hover:opacity-100"
          >
            <ImageIcon className="size-5" />
          </span>
        </button>
        <input
          ref={nameRef}
          autoFocus
          value={typed}
          maxLength={64}
          autoComplete="off"
          aria-label={gt`Name of the space`}
          placeholder={defaultAt !== undefined ? labelOf(defaultAt) : gt`Name of the space`}
          aria-invalid={shownProblem !== null}
          aria-describedby={shownProblem === null ? undefined : problemId}
          onChange={(event) => setTyped(event.target.value)}
          className="h-10 min-w-0 flex-1 rounded-nd-panel border border-nd-line-input bg-nd-raised px-3.25 text-sm text-nd-text outline-none placeholder:text-nd-text-faint focus:border-nd-text-faint aria-invalid:border-destructive"
        />
      </div>
      {shownProblem === null ? null : (
        <p
          id={problemId}
          role="alert"
          className="mt-1.5 ps-17.5 text-xs text-destructive-foreground"
        >
          {shownProblem === "taken"
            ? gt`Another space already has this name.`
            : gt`Give this space a name.`}
        </p>
      )}
      <div className="mt-4 flex gap-1.5">
        <Button variant="outline" size="sm" type="button" onClick={() => setChoosingImage(true)}>
          {hasImage ? null : <ImageIcon />}
          {hasImage ? gt`Replace the image` : gt`Import an image`}
        </Button>
        {hasImage ? (
          <Button variant="ghost-muted" size="sm" type="button" onClick={() => setImage(null)}>
            {gt({ context: "button, takes the image of a space away" })`Remove`}
          </Button>
        ) : null}
      </div>
      {hasImage ? null : (
        <>
          <RadioGroup
            aria-label={gt`Color`}
            value={color}
            onValueChange={(value: string) => setColor(value)}
            className="-mx-1.25 mt-4 flex flex-wrap gap-0.5"
          >
            {SPACE_COLORS.map((value) => (
              <Swatch key={value} name={colorNames[value]} value={value}>
                <span className="size-5 rounded-full" style={{ background: value }} />
              </Swatch>
            ))}
          </RadioGroup>
          <RadioGroup
            aria-label={gt`Icon`}
            value={icon === null || spaceGlyph(icon) === null ? LETTER : icon}
            onValueChange={(value: string) => setIcon(value === LETTER ? null : value)}
            className="-ms-1.25 -me-1.5 mt-1.5 flex flex-wrap gap-x-px gap-y-0.5"
          >
            <Swatch name={gt`First letter`} value={LETTER}>
              <span className="font-semibold">{spaceLetter(name)}</span>
            </Swatch>
            {SPACE_ICONS.map((value) => (
              <Swatch key={value} name={iconNames[value]} value={value}>
                {spaceGlyph(value)}
              </Swatch>
            ))}
          </RadioGroup>
        </>
      )}
      {teams.length === 0 ? null : (
        <span id={botsLabelId} className="mt-5 mb-2 text-xs text-nd-text-faint">
          {gt({ context: "the bots of a space, title above their faces" })`Its bots`}
        </span>
      )}
      {teams.map(({ environmentId, bots }) => (
        <div
          key={environmentId}
          role="group"
          aria-labelledby={botsLabelId}
          aria-describedby={teams.length > 1 ? `${botsLabelId}-${environmentId}` : undefined}
          className="mb-1"
        >
          {teams.length > 1 ? (
            <span
              id={`${botsLabelId}-${environmentId}`}
              className="mb-0.5 block text-xs text-nd-text-muted"
            >
              {labelOf(environmentId)}
            </span>
          ) : null}
          <div className="-mx-1 flex flex-wrap gap-1">
            {bots.map((bot) => {
              const ref = { environmentId, id: bot.id };
              const checked = includesBot(chosen, ref);
              // It leaves its server's own space by joining another one.
              const stays =
                edited?.id === view.servers.get(environmentId)?.defaultId &&
                includesBot(before, ref);
              const now = view.spaces.find((space) =>
                sameSpace(spaceRefOf(space), spaceRefOfBot(view, environmentId, bot.id)),
              );
              const label = stays
                ? gt`${{ bot: bot.name }}, choose another space to take it out`
                : checked || now === undefined || isEdited(spaceRefOf(now))
                  ? bot.name
                  : gt`${{ bot: bot.name }}, now in ${{ space: now.name }}`;
              return (
                <SharedTooltipTrigger
                  key={bot.id}
                  render={
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={checked}
                      aria-disabled={stays}
                      aria-label={label}
                      onClick={() => {
                        if (stays) return;
                        setChosen(
                          checked
                            ? chosen.filter((entry) => !isSameBot(entry, ref))
                            : [...chosen, ref],
                        );
                      }}
                      className={cn(
                        "grid size-11 cursor-pointer place-items-center rounded-nd-item border border-transparent outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-checked:border-nd-line-selected aria-checked:bg-nd-selected-in-panel [&:not(:hover,[aria-checked=true])>*]:opacity-45",
                        stays && "cursor-default",
                      )}
                    />
                  }
                  label={label}
                >
                  <span>
                    <FlatFace environmentId={environmentId} bot={bot} mood="idle" size={30} still />
                  </span>
                </SharedTooltipTrigger>
              );
            })}
          </div>
        </div>
      ))}
      {serversInSpace.size > 1 ? (
        <p role="status" className="mt-1.5 text-xs text-nd-text-muted">
          {gt`These bots are on several machines. Two bots only write to each other on the same one.`}
        </p>
      ) : null}
      <div className="mt-5 flex justify-end gap-1.5">
        <Button variant="outline" size="sm" type="button" onClick={onClose}>
          {gt`Cancel`}
        </Button>
        <Button type="submit" size="sm" aria-disabled={saving}>
          {edited === null ? gt`Create the space` : gt`Save`}
        </Button>
      </div>
    </form>
  );
}

/** The window that makes a space or changes one, opened from the list or from a bot's menu. */
export function SpaceFormDialog() {
  const form = useSpaceFormStore((state) => state.form);
  const show = useSpaceFormStore((state) => state.show);
  const close = () => show(null);
  const stepBackRef = useRef<(() => void) | null>(null);
  return (
    <Dialog
      open={form !== null}
      onOpenChange={(open, details) => {
        if (open) return;
        // A held Escape takes one step back, not all of them.
        if (details.reason === "escape-key" && details.event.repeat) return details.cancel();
        // Closing would lose all that was typed for a step of the image.
        if (details.reason === "escape-key" && stepBackRef.current !== null) stepBackRef.current();
        else close();
      }}
    >
      <DialogPopup showCloseButton={false} className="max-w-104">
        {form === null ? null : (
          <SpaceFields form={form} stepBackRef={stepBackRef} onClose={close} />
        )}
      </DialogPopup>
    </Dialog>
  );
}
