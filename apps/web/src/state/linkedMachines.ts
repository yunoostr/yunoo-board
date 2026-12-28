import { useAtomValue } from "@effect/atom-react";
import type { Bot, EnvironmentId } from "@yunoo/contracts";
import { Atom } from "effect/reactivity";
import { useEffect, useEffectEvent } from "react";

import { botEnvironment } from "./bots";
import { environmentIdsKey } from "./environmentAtomList";
import {
  offersLinkedEnvironmentsAtom,
  peerLinkEnvironment,
  useLinkedEnvironments,
} from "./peerLinks";
import { environmentSummaries } from "./presentation";
import { environmentQueryDataAtom, useEnvironmentQuery } from "./query";

/** What is known here of a machine linked to the one an automation runs on. */
export interface LinkedMachine {
  /** Null when neither the link nor this app names it. */
  readonly name: string | null;
  /** The automation's machine could not reach it when it last looked. */
  readonly isOff: boolean;
  /** Its bots, as it sends them now; null while this app is not connected to it. */
  readonly bots: ReadonlyArray<Bot> | null;
}

const LOOK_AGAIN_MS = 30_000;

/** The bots of each environment, null for one that is not connected, in the order of the ids. */
const botsOfAtom = Atom.family((key: string) =>
  Atom.make((get): ReadonlyArray<ReadonlyArray<Bot> | null> => {
    if (key === "") return [];
    const connected = new Set(get(environmentSummaries.connectedEnvironmentIdsAtom));
    return (key.split("\n") as EnvironmentId[]).map((environmentId) =>
      connected.has(environmentId)
        ? get(environmentQueryDataAtom(botEnvironment.list({ environmentId, input: {} })))
        : null,
    );
  }).pipe(Atom.withLabel(`linked-machines:bots:${key}`)),
);
const offersNoLinksAtom = Atom.make(false).pipe(Atom.withLabel("linked-machines:none"));

/** The machines `ids` as `environmentId` reaches them. Reads nothing without one. */
export function useLinkedMachines(
  environmentId: EnvironmentId,
  ids: ReadonlyArray<EnvironmentId>,
): ReadonlyMap<string, LinkedMachine> {
  const isNeeded = ids.length > 0;
  const isOffered = useAtomValue(
    isNeeded ? offersLinkedEnvironmentsAtom(environmentId) : offersNoLinksAtom,
  );
  const links = useEnvironmentQuery(
    isOffered ? peerLinkEnvironment.list({ environmentId, input: {} }) : null,
  );
  const names = useLinkedEnvironments(isNeeded ? environmentId : null, ids[0]);
  const bots = useAtomValue(botsOfAtom(environmentIdsKey(ids)));
  const off = new Set(
    (links.data?.links ?? []).flatMap((link) =>
      link.status === "unreachable" ? [link.environmentId] : [],
    ),
  );
  const isAnyOff = ids.some((id) => off.has(id));
  const lookAgain = useEffectEvent(links.refresh);
  // oxlint-disable-next-line yunoo/no-unreasoned-state-sync -- a machine that comes back is not pushed, so one said to be off is looked for again
  useEffect(() => {
    if (!isAnyOff) return;
    const timer = setInterval(lookAgain, LOOK_AGAIN_MS);
    return () => clearInterval(timer);
  }, [isAnyOff]);
  return new Map(
    ids.map((id, at) => [
      id,
      { name: names.get(id) ?? null, isOff: off.has(id), bots: bots[at] ?? null },
    ]),
  );
}
