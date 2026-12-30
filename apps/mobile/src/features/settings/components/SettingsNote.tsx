import { AppText, type AppTextProps } from "../../../components/ui/AppText";
import { cn } from "../../../lib/cn";
import { useRowForm } from "../../../new-design/rows/row-form-context";
import { RowFormNote } from "../../../new-design/rows/RowFormParts";

/** A sentence between the sections of a settings page, in line with their titles. */
export function SettingsNote({ className, ...props }: AppTextProps) {
  if (useRowForm()) {
    return <RowFormNote {...props} className={cn(className, "px-0 android:px-0")} />;
  }
  return <AppText {...props} className={cn("px-2", className)} />;
}
