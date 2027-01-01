import { defineChunk } from "../../lib/chunk";

/** A thread's right panel, which most threads open without. */
export const rightPanelChunk = defineChunk(() => import("./rightPanelModules"));
