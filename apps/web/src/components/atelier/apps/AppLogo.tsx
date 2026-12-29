import { sourceControlClients } from "@yunoo/client-runtime/source-control-clients";
import { useState } from "react";

import { cn } from "~/lib/utils";
import { sourceControlIcon } from "~/sourceControlPresentation";
import { LinearIcon } from "../../Icons";
import type { AtelierApp } from "./atelierApps.logic";
import airtable from "./logos/airtable.svg";
import asana from "./logos/asana.svg";
import composio from "./logos/composio.svg";
import figma from "./logos/figma.svg";
import gmail from "./logos/gmail.svg";
import googlecalendar from "./logos/googlecalendar.svg";
import googledocs from "./logos/googledocs.svg";
import googledrive from "./logos/googledrive.svg";
import googlesheets from "./logos/googlesheets.svg";
import hubspot from "./logos/hubspot.svg";
import jira from "./logos/jira.svg";
import microsoftTeams from "./logos/microsoft_teams.svg";
import notion from "./logos/notion.svg";
import outlook from "./logos/outlook.svg";
import salesforce from "./logos/salesforce.svg";
import slack from "./logos/slack.svg";
import supabase from "./logos/supabase.svg";
import twitter from "./logos/twitter.svg";

/** The best known apps' logos come with Yunoo: they show at once, and without Composio. */
const BUNDLED: ReadonlyMap<string, string> = new Map([
  ["airtable", airtable],
  ["asana", asana],
  ["composio", composio],
  ["figma", figma],
  ["gmail", gmail],
  ["googlecalendar", googlecalendar],
  ["googledocs", googledocs],
  ["googledrive", googledrive],
  ["googlesheets", googlesheets],
  ["hubspot", hubspot],
  ["jira", jira],
  ["microsoft_teams", microsoftTeams],
  ["notion", notion],
  ["outlook", outlook],
  ["salesforce", salesforce],
  ["slack", slack],
  ["supabase", supabase],
  ["twitter", twitter],
]);

const github = sourceControlClients.find("github");
const GitHubIcon = github === undefined ? null : sourceControlIcon(github);

/** White or blue marks drawn for a black tile. */
const ON_BLACK = new Set(["twitter", "composio"]);

export const isBundled = (slug: string) =>
  slug === "linear" || slug === "github" || BUNDLED.has(slug);

/** A bundled logo filling its box; nothing for an app that has none. */
export function BundledLogo(props: { readonly slug: string; readonly className?: string }) {
  if (props.slug === "linear") {
    return <LinearIcon aria-hidden className={props.className} style={{ color: "#7b86ea" }} />;
  }
  if (props.slug === "github") {
    return GitHubIcon && <GitHubIcon className={cn("text-foreground", props.className)} />;
  }
  const source = BUNDLED.get(props.slug);
  if (source === undefined) return null;
  if (!ON_BLACK.has(props.slug)) {
    return (
      <img
        src={source}
        alt=""
        draggable={false}
        className={cn("object-contain", props.className)}
      />
    );
  }
  return (
    <span
      className={cn("flex items-center justify-center bg-black", props.className)}
      style={{ borderRadius: "22%" }}
    >
      <img src={source} alt="" draggable={false} className="size-[72%] object-contain" />
    </span>
  );
}

/**
 * An app's logo in a list. The server serves the ones Yunoo does not bring; the app's initial holds
 * the place until it is there, and stays when it never comes.
 */
export function AppLogo(props: {
  readonly app: Pick<AtelierApp, "slug" | "name" | "darkLogo">;
  readonly logos: string | null;
}) {
  const { app } = props;
  const [loaded, setLoaded] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  if (isBundled(app.slug)) {
    return (
      <span className="flex size-[34px] items-center justify-center">
        <BundledLogo slug={app.slug} className="size-[30px]" />
      </span>
    );
  }
  const source = props.logos === null ? null : `${props.logos}${encodeURIComponent(app.slug)}`;
  const shown = source !== null && loaded === source;
  return (
    <span className="relative flex size-[34px] items-center justify-center">
      {shown ? null : (
        <span
          aria-hidden
          className="flex size-full items-center justify-center rounded-xl border bg-card text-sm font-medium text-muted-foreground"
        >
          {(Array.from(app.name)[0] ?? "").toUpperCase()}
        </span>
      )}
      {source === null || failed === source ? null : (
        <img
          key={source}
          src={source}
          alt=""
          loading="lazy"
          draggable={false}
          onLoad={() => setLoaded(source)}
          onError={() => setFailed(source)}
          className={cn(
            "absolute inset-0 m-auto size-[30px] object-contain",
            app.darkLogo && "rounded-lg dark:bg-white dark:p-1",
            !shown && "opacity-0",
          )}
        />
      )}
    </span>
  );
}
