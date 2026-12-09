#!/usr/bin/env node

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import { Command } from "effect/cli";

export const YUNOO_COLORS = [
  "#5b7cf6",
  "#3fb8a1",
  "#f08a3c",
  "#e05a9c",
  "#8b5cf6",
  "#6cbf5c",
  "#e5534b",
  "#e9e4da",
] as const;

export const YUNOO_ACCESSORIES = ["glasses", "headphones", "hardhat", "magnifier"] as const;

export type YunooAccessory = (typeof YUNOO_ACCESSORIES)[number];

const CX = 32;
const CY = 39;
const RX = 23;
const RY = 20;

function shade(hex: string, factor: number) {
  const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)) as [
    number,
    number,
    number,
  ];
  const mix = (c: number) => Math.round(factor >= 0 ? c + (255 - c) * factor : c * (1 + factor));
  return `#${[r, g, b].map((c) => mix(c).toString(16).padStart(2, "0")).join("")}`;
}

function inside(x: number, y: number) {
  const dy = (y - CY) / (y < CY ? RY : RY * 0.92);
  return ((x - CX) / RX) ** 2 + dy ** 2 <= 1;
}

function body(color: string) {
  let out = `<ellipse cx="${CX}" cy="${CY}" rx="${RX}" ry="${RY}" fill="${shade(color, -0.32)}"/>`;
  for (let y = CY - RY; y <= CY + RY; y += 2) {
    for (let x = CX - RX; x <= CX + RX; x += 2) {
      if (!inside(x, y)) continue;
      const lit = Math.max(0, 1 - Math.hypot(x - (CX - 9), y - (CY - 10)) / (RX * 1.7));
      const r = 0.42 + 0.58 * lit;
      out += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(2)}" fill="${shade(color, 0.25 * lit)}"/>`;
    }
  }
  return out;
}

function sprout(color: string, stemFrom: number, stemTo: number, leafY: number) {
  const c = shade(color, -0.25);
  return (
    `<path d="M32 ${stemFrom} L32 ${stemTo}" stroke="${c}" stroke-width="2.4" stroke-linecap="round"/>` +
    `<ellipse cx="27.6" cy="${leafY}" rx="4.6" ry="2.6" fill="${c}" transform="rotate(-32 27.6 ${leafY})"/>` +
    `<ellipse cx="36.4" cy="${leafY}" rx="4.6" ry="2.6" fill="${c}" transform="rotate(32 36.4 ${leafY})"/>`
  );
}

function face(look: number) {
  let out = "";
  for (const ex of [24.5, 39.5]) {
    out +=
      `<ellipse cx="${ex}" cy="38" rx="4.6" ry="5.6" fill="#fbf7ef"/>` +
      `<ellipse cx="${ex + look}" cy="38.8" rx="2.9" ry="3.8" fill="#111"/>` +
      `<circle cx="${ex + look - 1.1}" cy="37" r="1.15" fill="#fff"/>`;
  }
  return (
    out +
    '<ellipse cx="18.5" cy="46" rx="2.6" ry="1.4" fill="#ff8fb1" opacity=".55"/>' +
    '<ellipse cx="45.5" cy="46" rx="2.6" ry="1.4" fill="#ff8fb1" opacity=".55"/>' +
    '<path d="M30 46.2 Q32 47.8 34 46.2" stroke="#111" stroke-width="1.2" fill="none" stroke-linecap="round"/>'
  );
}

const ACCESSORY_SVG: Record<YunooAccessory, string> = {
  glasses:
    '<g fill="none" stroke="#111" stroke-width="1.6"><circle cx="24.5" cy="38" r="6.6"/><circle cx="39.5" cy="38" r="6.6"/><path d="M31.1 37.4 Q32 36.4 32.9 37.4"/></g>',
  headphones:
    '<path d="M10.5 40 Q11 16.5 32 16 Q53 16.5 53.5 40" fill="none" stroke="#1d1d1f" stroke-width="3.2" stroke-linecap="round"/><rect x="6.5" y="34" width="7.5" height="12" rx="3.6" fill="#2b2b2e"/><rect x="50" y="34" width="7.5" height="12" rx="3.6" fill="#2b2b2e"/>',
  hardhat:
    '<path d="M13 27 Q14 13 32 12.5 Q50 13 51 27 Z" fill="#f5c542"/><rect x="9.5" y="25.5" width="45" height="4.2" rx="2.1" fill="#e0ad22"/><rect x="29.6" y="13" width="4.8" height="13" rx="2.2" fill="#e8b628"/>',
  magnifier:
    '<circle cx="39.5" cy="38" r="7.4" fill="#ffffff" fill-opacity=".14" stroke="#d6a640" stroke-width="2.2"/><path d="M44.8 43.6 L51.5 50.5" stroke="#8a5a2b" stroke-width="3.4" stroke-linecap="round"/>',
};

const GAZE: Record<YunooAccessory, number> = {
  glasses: 0,
  headphones: 0.6,
  hardhat: -0.5,
  magnifier: 0.8,
};

export function renderYunoo(color: string, accessory: YunooAccessory) {
  const hardhat = accessory === "hardhat";
  const layers = hardhat
    ? body(color) + face(GAZE[accessory]) + ACCESSORY_SVG[accessory] + sprout(color, 14, 9, 6.8)
    : sprout(color, 20.5, 13, 10.6) +
      body(color) +
      face(GAZE[accessory]) +
      ACCESSORY_SVG[accessory];
  const viewBox = hardhat ? "3.25 1.5 57.5 57.5" : "4.5 3.5 55 55";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}">${layers}</svg>\n`;
}

export function yunooCharacterFiles() {
  const files = new Map<string, string>();
  const index: Record<string, Record<string, string>> = {};
  for (const color of YUNOO_COLORS) {
    const entries: Record<string, string> = {};
    for (const accessory of YUNOO_ACCESSORIES) {
      const name = `${accessory}-${color.slice(1)}.svg`;
      files.set(name, renderYunoo(color, accessory));
      entries[accessory] = name;
    }
    index[color] = entries;
  }
  files.set("index.json", `${JSON.stringify(index, null, 2)}\n`);
  return files;
}

const writeYunooCharacters = Effect.fn("writeYunooCharacters")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const outputDir = yield* path.fromFileUrl(
    new URL("../packages/shared/assets/yunoo-characters/", import.meta.url),
  );
  yield* fs.makeDirectory(outputDir, { recursive: true });
  const files = yunooCharacterFiles();
  for (const [name, content] of files) {
    yield* fs.writeFileString(path.join(outputDir, name), content);
  }
  yield* Effect.log(`[yunoo-characters] Wrote ${files.size} files to ${outputDir}`);
});

const command = Command.make("yunoo-characters", {}, writeYunooCharacters).pipe(
  Command.withDescription("Generate the yunoo character SVGs and their index."),
);

if (import.meta.main) {
  Command.run(command, { version: "0.0.0" }).pipe(
    Effect.provide(NodeServices.layer),
    NodeRuntime.runMain,
  );
}
