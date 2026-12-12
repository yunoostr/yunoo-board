export type MobileStageLabel = "Dev" | "Preview";

export function resolveMobileStageLabel(appVariant: unknown): MobileStageLabel | null {
  // oxlint-disable-next-line yunoo/no-untranslated-copy -- release channel names
  if (appVariant === "development") return "Dev";
  // oxlint-disable-next-line yunoo/no-untranslated-copy -- release channel names
  if (appVariant === "preview") return "Preview";
  return null;
}
