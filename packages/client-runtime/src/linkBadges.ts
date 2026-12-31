/**
 * What a link in a message points at, read from its address alone, and whether the text it was
 * given names that thing. Addresses come from agents and web pages, so only the real host counts.
 */
import { LinearReference } from "@yunoo/contracts";
import {
  parseLinearIssueUrl,
  parseLinearProjectUrl,
} from "@yunoo/issue-tracker-linear/shared/issueUrl";
import { safeDecodeURIComponent } from "@yunoo/shared/markdownLinks";
import { parseUrl } from "@yunoo/shared/url";
import * as Schema from "effect/Schema";

import { sourceControlClients } from "./sourceControlClients.ts";

export type LinkBadgeTarget =
  | {
      readonly kind: "linear";
      readonly reference: LinearReference;
      /** An issue's `ENG-12`; null for a project. */
      readonly number: string | null;
      /** The name the address spells, or empty: the server's copy has the real one. */
      readonly guess: string;
    }
  | {
      readonly kind: "pull-request" | "issue";
      readonly host: string;
      readonly repository: string;
      /** As `#12`. */
      readonly number: string;
    }
  | { readonly kind: "site"; readonly host: string; readonly name: string };

/** One reference the server refuses would leave every link asked about with it unnamed. */
const isLinearReference = Schema.is(LinearReference);

/** Longest host shown whole. Past it the end stays: the registered domain is what identifies it. */
const HOST_LIMIT = 34;
const PATH_LIMIT = 28;
/** Control, format and line separator characters: they reorder or hide the text around them. */
const UNSAFE_TEXT = /[\p{C}\p{Zl}\p{Zp}]/u;

/** Decoded for reading, unless what it hides would change how the rest reads. */
function readable(segment: string): string {
  const decoded = safeDecodeURIComponent(segment);
  return UNSAFE_TEXT.test(decoded) ? segment : decoded;
}

/** `rentree-de-janvier` as `Rentree de janvier`; empty when it spells nothing readable. */
function nameFromSlug(slug: string): string {
  const words = safeDecodeURIComponent(slug).replaceAll("-", " ").trim();
  if (UNSAFE_TEXT.test(words)) return "";
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function siteName(url: URL): string {
  const host = url.host.replace(/^www\./, "");
  if (host.length > HOST_LIMIT) return `…${host.slice(-HOST_LIMIT)}`;
  const path = readable(url.pathname.replace(/\/+$/, ""));
  if (path.length <= PATH_LIMIT) return host + path;
  const last = path.slice(path.lastIndexOf("/") + 1);
  return `${host}/…/${last.length > PATH_LIMIT ? `${last.slice(0, PATH_LIMIT)}…` : last}`;
}

/** Null for an address that is not a web page. */
export function linkBadgeTarget(href: string): LinkBadgeTarget | null {
  const url = parseUrl(href);
  if (url === null || (url.protocol !== "https:" && url.protocol !== "http:")) return null;
  const issue = parseLinearIssueUrl(url);
  if (issue !== null && isLinearReference({ ...issue, type: "issue" })) {
    return {
      kind: "linear",
      reference: { workspace: issue.workspace, type: "issue", key: issue.key },
      number: issue.key,
      guess: nameFromSlug(url.pathname.split("/")[4] ?? ""),
    };
  }
  const project = parseLinearProjectUrl(url);
  if (project !== null && isLinearReference({ ...project, type: "project", key: project.id })) {
    return {
      kind: "linear",
      reference: { workspace: project.workspace, type: "project", key: project.id },
      number: null,
      guess: nameFromSlug(project.slug),
    };
  }
  // The parsers also read a self-hosted server by its shape, which any site can imitate.
  const isPublicHost =
    url.port === "" &&
    sourceControlClients.findByPublicDomain(url.hostname)?.publicHost === url.hostname;
  if (isPublicHost) {
    const pullRequest = sourceControlClients.parseChangeRequestUrl(href)?.link;
    if (pullRequest !== undefined) {
      return {
        kind: "pull-request",
        host: url.hostname,
        repository: pullRequest.repository,
        number: `#${pullRequest.number}`,
      };
    }
    const hostIssue = sourceControlClients.parseIssueUrl(href)?.link;
    if (hostIssue !== undefined) {
      return {
        kind: "issue",
        host: url.hostname,
        repository: hostIssue.scope,
        number: `#${hostIssue.key}`,
      };
    }
  }
  return { kind: "site", host: url.host, name: siteName(url) };
}

const folded = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** A bare number, as `ENG-12`, `#12`, `PR #12` or `acme/site#12`. */
const NUMBER_LABEL =
  /^(?:[a-z][a-z0-9_]*-\d+|(?:(?:pr|mr|pull request|issue)\s*)?[#!]?\d+|[\w.-]+(?:\/[\w.-]+)*[#!]\d+)$/i;
const withoutScheme = (address: string) =>
  address.replace(/^(?:https?:\/\/)?(?:www\.)?/i, "").replace(/\/+$/, "");

/** The longest text compared with a link's address and names; a longer one only as it is. */
const COMPARED_LENGTH = 512;

const isOwnAddress = (text: string, href: string) =>
  text.length > COMPARED_LENGTH
    ? text === href
    : withoutScheme(text) === withoutScheme(href) ||
      // The same address written another way: an international domain, or escaped characters.
      parseUrl(text)?.href === parseUrl(href)?.href;

/**
 * What finding in a thread reads for a link. A bare address counts as the name it gives its badge
 * by itself; a text someone wrote counts as written, also where the badge shows a name only this
 * client knows. The server counts with it and the client highlights with it, so they always agree.
 */
export function linkFindText(label: string, href: string): string {
  const target = linkBadgeTarget(href);
  if (target === null || !isOwnAddress(label.trim(), href)) return label;
  switch (target.kind) {
    case "site":
      return target.name;
    case "linear":
      return [target.guess, target.number].filter(Boolean).join(" ") || label;
    default:
      return `${target.repository} ${target.number}`;
  }
}

/**
 * Whether a link's text only names its target: its address, its number, or one of the `names`
 * Yunoo has for it. Any other text was chosen by whoever wrote it, and stays as written.
 */
export function isLinkTargetLabel(
  label: string,
  href: string,
  target: LinkBadgeTarget,
  names: ReadonlyArray<string>,
): boolean {
  const text = label.trim();
  if (text.length === 0) return true;
  if (isOwnAddress(text, href)) return true;
  if (text.length > COMPARED_LENGTH) return false;
  if (target.kind === "site") return false;
  if (NUMBER_LABEL.test(text)) return true;
  const { number } = target;
  const words = folded(text);
  const bare = number === null ? words : words.replace(folded(number), "").trim();
  return names.some((name) => {
    const known = folded(name);
    return known.length > 0 && (known === words || known === bare);
  });
}
