import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import type { ComponentProps, ReactElement } from "react";

import { YUNOO_COLORS } from "@yunoo/contracts";
import { botEnvironment } from "~/state/bots";
import { primaryEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { Button } from "../ui/button";
import { Bouille } from "./Bouille";
import { TEAM_LEAD_TEMPLATE } from "./teamLeadTemplate";

const BODY = "M50 16 C77 16 92 36 92 58 C92 80 74 91 50 91 C26 91 8 80 8 58 C8 36 23 16 50 16 Z";

/** True when the server is reachable and the user may create bots. */
export function useCanCreateBot() {
  const environmentId = useAtomValue(primaryEnvironmentIdAtom);
  const allowed = useAtomValue(botEnvironment.create.permissionAtom(environmentId));
  return environmentId !== null && allowed;
}

/** The empty spot where a bot will stand: a dashed bouille, eyes closed, never animated. */
export function FreeSpot(props: { size: number; className?: string }) {
  return (
    <svg
      viewBox="0 0 100 100"
      width={props.size}
      height={props.size}
      aria-hidden
      className={props.className}
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
    >
      <path d={BODY} strokeWidth="3" strokeDasharray="2 7" />
      <path d="M30 56 Q37 63 44 56 M56 56 Q63 63 70 56" strokeWidth="3.5" />
    </svg>
  );
}

/** A link that is a real button: disabled, it renders no link at all. */
function CreateBotButton({
  role,
  color,
  template,
  ...props
}: {
  role?: string;
  color?: (typeof YUNOO_COLORS)[number];
  template?: "team-lead" | undefined;
} & Omit<ComponentProps<typeof Button>, "render" | "disabled">): ReactElement {
  const canCreate = useCanCreateBot();
  return (
    <Button
      {...props}
      disabled={!canCreate}
      render={
        canCreate ? (
          <Link
            to="/bots/new"
            search={
              role === undefined || color === undefined
                ? {}
                : { role, color, ...(template === undefined ? {} : { template }) }
            }
          />
        ) : undefined
      }
    />
  );
}

function useTemplates() {
  const gt = useGT();
  return [
    {
      role: "Web developer",
      name: gt`Web dev`,
      about: gt`Front end, accessibility`,
      color: "#38a8f5",
      accessory: "headphones",
    },
    {
      role: "Code reviewer",
      name: gt`Reviewer`,
      about: gt`Reads every PR`,
      color: "#8b5cf6",
      accessory: "glasses",
    },
    {
      role: "Backend developer",
      name: gt`Backend`,
      about: gt`API, database, migrations`,
      color: "#3fb8a1",
      accessory: "hardhat",
    },
    {
      role: TEAM_LEAD_TEMPLATE.role,
      name: gt`Team lead`,
      about: gt`Splits issues, hands them out, tells you what's stuck.`,
      color: TEAM_LEAD_TEMPLATE.color,
      accessory: TEAM_LEAD_TEMPLATE.accessory,
      template: "team-lead",
    },
  ] as const;
}

/** What the Bots page and Settings › Bots show while there is no bot. */
export function BotsEmptyState() {
  const templates = useTemplates();
  return (
    <div
      data-testid="bots-empty-state"
      className="flex flex-col items-center gap-3 px-4 py-12 text-center"
    >
      <FreeSpot size={120} className="text-muted-foreground" />
      <h2 className="mt-2 text-lg font-semibold">
        <T>Nobody here. For now.</T>
      </h2>
      <p className="text-sm text-muted-foreground">
        <T>Create a bot, give it a role: it opens its eyes.</T>
      </p>
      <CreateBotButton size="sm-pill" className="mt-1">
        <T>Create my first bot</T>
      </CreateBotButton>
      <p className="mt-6 text-xs text-muted-foreground">
        <T>Or start from a template:</T>
      </p>
      <ul className="grid w-full max-w-2xl grid-cols-1 gap-2 sm:grid-cols-2">
        {templates.map((template) => (
          <li key={template.role} className="list-none">
            <CreateBotButton
              role={template.role}
              color={template.color}
              template={"template" in template ? template.template : undefined}
              variant="outline"
              size="multiline"
              className="h-full w-full justify-start text-left"
            >
              <Bouille
                color={template.color}
                accessory={template.accessory}
                state="idle"
                size={32}
                still
                className="size-8 shrink-0"
              />
              <span className="flex min-w-0 flex-col ps-1">
                <span className="truncate text-sm font-medium">{template.name}</span>
                <span className="line-clamp-2 text-xs font-normal text-muted-foreground">
                  {template.about}
                </span>
              </span>
            </CreateBotButton>
          </li>
        ))}
      </ul>
    </div>
  );
}
