import { FramedUsagePage } from "../new-design/usage/FramedUsagePage";
import { useUsagePage } from "./useUsagePage";

export function UsagePage() {
  const page = useUsagePage();
  return <FramedUsagePage page={page} />;
}
