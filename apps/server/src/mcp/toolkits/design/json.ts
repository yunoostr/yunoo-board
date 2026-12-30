import type { DesignProps } from "@yunoo/contracts";

export type Json = DesignProps[string];
export type JsonObject = { readonly [key: string]: Json };

export const isObject = (value: Json | undefined): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);
