import { createFileRoute } from "@tanstack/react-router";

import { SkillPage } from "../components/atelier/SkillPage";

function SkillRoute() {
  return <SkillPage name={Route.useParams().name} />;
}

export const Route = createFileRoute("/_chat/atelier/skills/$name")({
  component: SkillRoute,
});
