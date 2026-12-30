import { createFileRoute } from "@tanstack/react-router";

import { SkillPage } from "../components/atelier/SkillPage";
import { useAppFrame } from "../components/new-design/appFrameSlots";
import { NewSkillPage } from "../components/new-design/atelier/NewSkillPage";

function SkillRoute() {
  const Page = useAppFrame() === null ? SkillPage : NewSkillPage;
  return <Page name={Route.useParams().name} env={Route.useSearch().env} />;
}

export const Route = createFileRoute("/_chat/atelier/skills/$name")({
  validateSearch: (raw: Record<string, unknown>): { env?: string | undefined } => ({
    env: typeof raw.env === "string" && raw.env !== "" ? raw.env.slice(0, 200) : undefined,
  }),
  component: SkillRoute,
});
