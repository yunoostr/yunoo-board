import { AppText, type AppTextProps } from "../../../components/ui/AppText";
import { cn } from "../../../lib/cn";
import { useRowForm } from "../../../new-design/rows/row-form-context";

/** A sentence between the sections of a settings page, in line with their titles. */
export function SettingsNote({ className, ...props }: AppTextProps) {
  const rowForm = useRowForm();
  return (
    <AppText
      {...props}
      className={rowForm ? cn(className, "px-0 text-sm android:px-0") : cn("px-2", className)}
    />
  );
}
