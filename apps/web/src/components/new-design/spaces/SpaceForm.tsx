import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import type { ListedSpace } from "@yunoo/client-runtime/state/open-space";
import {
  type AtomCommandResult,
  squashAtomCommandFailure,
} from "@yunoo/client-runtime/state/runtime";
import { spaceOfBot } from "@yunoo/client-runtime/state/spaces";
import {
  type BotId,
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
  spaceEnvironment,
  useEditableSpaceServers,
  useSpaceView,
  whenSpaceListed,
} from "~/state/spaces";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../../ui/button";
import { Dialog, DialogPopup } from "../../ui/dialog";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../../ui/select";
import { SharedTooltipTrigger } from "../../ui/shared-tooltip";
import { FlatFace } from "../FlatFace";
import { SpaceIcon, spaceGlyph, spaceLetter, SpaceMark, SpacePicture } from "./SpaceIcon";
import { SpaceImageSteps } from "./SpaceImageSteps";
import { type SpaceForm, useSpaceFormStore } from "./spaceFormStore";
import { useSpaceOutcome } from "./useSpaceActions";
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
      ? (view.spaces.find(
          (space) =>
            space.environmentId === form.space.environmentId && space.id === form.space.spaceId,
        ) ?? null)
      : null,
  );
  const [environmentId, setEnvironmentId] = useState<EnvironmentId | null>(() => {
    if (form.kind === "edit") return form.space.environmentId;
    if (form.bot !== undefined) return form.bot.environmentId;
    const open = view.open?.environmentId;
    return open !== undefined && editable.includes(open) ? open : (editable[0] ?? null);
  });
  const server = environmentId === null ? undefined : view.servers.get(environmentId);
  const spaces = view.spaces.filter((space) => space.environmentId === environmentId);
  const [before] = useState<ReadonlyArray<BotId>>(() =>
    edited === null || server === undefined
      ? []
      : entries.flatMap((entry) =>
          entry.environmentId === edited.environmentId &&
          spaceOfBot(server, entry.bot.id) === edited.id
            ? [entry.bot.id]
            : [],
        ),
  );
  const [typed, setTyped] = useState(edited?.name ?? "");
  const [color, setColor] = useState(
    () =>
      edited?.color ??
      SPACE_COLORS.find((candidate) => !spaces.some((space) => space.color === candidate)) ??
      SPACE_COLORS[0],
  );
  const [icon, setIcon] = useState<string | null>(edited?.icon ?? null);
  /** The image to send; null takes away the one it has, undefined leaves it. */
  const [image, setImage] = useState<string | null>();
  const [choosingImage, setChoosingImage] = useState(false);
  const [chosen, setChosen] = useState<ReadonlyArray<BotId>>(
    form.kind === "new" && form.bot !== undefined ? [form.bot.id] : before,
  );
  const [submitted, setSubmitted] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Two clicks can arrive before the render that `saving` causes.
  const running = useRef(false);

  const isDefault = edited?.isDefault === true;
  const hasImage = image === undefined ? edited?.image !== undefined : image !== null;
  const name = typed.trim();
  const others = spaces.filter((space) => space.id !== edited?.id);
  const problem = refused === name ? "taken" : nameProblem(name, others, isDefault);
  // An empty field is only a fault once the person tried to go on without a name.
  const shownProblem = problem === "missing" && !submitted ? null : problem;
  const serverLabel =
    environments.find((environment) => environment.environmentId === environmentId)?.label ?? "";
  // The order the bar shows them in.
  const order = lists
    .filter((list) => list.environmentId === environmentId)
    .flatMap(({ layout }) => [
      ...layout.ungrouped,
      ...layout.groups.flatMap((group) => group.botIds),
    ]);
  const bots = order.flatMap((id) => {
    const entry = entries.find(
      (candidate) => candidate.environmentId === environmentId && candidate.bot.id === id,
    );
    return entry === undefined ? [] : [entry.bot];
  });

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

  const save = async (at: EnvironmentId) => {
    if (edited === null) {
      const result = await create({
        environmentId: at,
        input: {
          name,
          color,
          icon,
          ...(typeof image === "string" ? { image } : {}),
          ...(chosen.length === 0 ? {} : { addBots: chosen }),
        },
      });
      if (failed(result, gt`Could not create ${{ space: name }}`)) return;
      onClose();
      if (result._tag !== "Success") return;
      const made = { environmentId: at, spaceId: result.value.id };
      await whenSpaceListed(made);
      enter(made);
      return;
    }
    const addBots = chosen.filter((id) => !before.includes(id));
    const removeBots = before.filter((id) => !chosen.includes(id));
    const changes = {
      ...(name === edited.name ? {} : { name: name === "" ? null : name }),
      ...(color === edited.color ? {} : { color }),
      ...(icon === edited.icon ? {} : { icon }),
      ...(image === undefined || (image === null && edited.image === undefined) ? {} : { image }),
      ...(addBots.length === 0 ? {} : { addBots }),
      ...(removeBots.length === 0 ? {} : { removeBots }),
    };
    if (Object.keys(changes).length > 0) {
      const result = await update({ environmentId: at, input: { id: edited.id, ...changes } });
      if (failed(result, gt`Could not save ${{ space: edited.name }}`)) return;
    }
    onClose();
  };

  const submit = async () => {
    setSubmitted(true);
    if (problem !== null) {
      nameRef.current?.focus();
      return;
    }
    if (environmentId === null || running.current) return;
    running.current = true;
    setSaving(true);
    await save(environmentId);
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
          placeholder={isDefault ? serverLabel : gt`Name of the space`}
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
      {form.kind === "new" && form.bot === undefined && editable.length > 1 ? (
        <>
          <span className="mt-5 mb-2 text-xs text-nd-text-faint">{gt`Environment`}</span>
          <Select
            value={environmentId}
            onValueChange={(id) => {
              const next = editable.find((candidate) => candidate === id);
              if (next === undefined || next === environmentId) return;
              setEnvironmentId(next);
              setChosen([]);
            }}
          >
            <SelectTrigger aria-label={gt`Environment`} size="sm">
              <SelectValue>{serverLabel}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              {environments
                .filter((environment) => editable.includes(environment.environmentId))
                .map((environment) => (
                  <SelectItem key={environment.environmentId} value={environment.environmentId}>
                    {environment.label}
                  </SelectItem>
                ))}
            </SelectPopup>
          </Select>
        </>
      ) : null}
      {bots.length === 0 ? null : (
        <>
          <span id={botsLabelId} className="mt-5 mb-2 text-xs text-nd-text-faint">
            {gt({ context: "the bots of a space, title above their faces" })`Its bots`}
          </span>
          <div role="group" aria-labelledby={botsLabelId} className="-mx-1 flex flex-wrap gap-1">
            {bots.map((bot) => {
              const checked = chosen.includes(bot.id);
              // It leaves the default space by joining another one.
              const stays = isDefault && before.includes(bot.id);
              const now =
                server === undefined
                  ? undefined
                  : spaces.find((space) => space.id === spaceOfBot(server, bot.id));
              const label = stays
                ? gt`${{ bot: bot.name }}, choose another space to take it out`
                : checked || now === undefined || now.id === edited?.id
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
                          checked ? chosen.filter((id) => id !== bot.id) : [...chosen, bot.id],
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
                    <FlatFace
                      environmentId={environmentId!}
                      bot={bot}
                      mood="idle"
                      size={30}
                      still
                    />
                  </span>
                </SharedTooltipTrigger>
              );
            })}
          </div>
        </>
      )}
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
