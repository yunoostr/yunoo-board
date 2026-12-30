import { useNavigate } from "@tanstack/react-router";

import { AddMcpServerDialog } from "../settings/McpServerDialog";
import { ImportSkillFolder } from "./ImportSkillFolder";
import { SkillEditor } from "./SkillEditor";
import { SkillFromGithub } from "./SkillFromGithub";
import { SkillWithBot } from "./SkillWithBot";
import type { AtelierPageState } from "./useAtelierPage";

/** The window the "Add" menu opened. */
export function AtelierDialogs({ page }: { readonly page: AtelierPageState }) {
  const navigate = useNavigate();
  const { adding, bots, botsById, byHand, drafts, environmentId, forBot, setAdding } = page;
  if (environmentId === null || adding === null) return null;
  return adding === "github" ? (
    <SkillFromGithub
      environmentId={environmentId}
      bots={bots}
      onClose={() => setAdding(null)}
      onInstalled={(name) => {
        setAdding(null);
        void navigate({
          to: "/atelier/skills/$name",
          params: { name },
          search: { env: environmentId },
        });
      }}
    />
  ) : adding === "server" ? (
    <AddMcpServerDialog
      environmentId={environmentId}
      configs={byHand.configs}
      addedFor="no-one"
      onClose={() => setAdding(null)}
      onAdded={(name) =>
        void navigate({
          to: "/atelier/servers/$name",
          params: { name },
          search: { env: environmentId },
        })
      }
    />
  ) : adding === "import" ? (
    <ImportSkillFolder onClose={() => setAdding(null)} onRead={setAdding} />
  ) : adding === "with-bot" ? (
    <SkillWithBot
      environmentId={environmentId}
      bots={bots}
      botId={forBot?.id ?? null}
      onClose={() => setAdding(null)}
      onStarted={(botDraft) => setAdding({ botDraft })}
    />
  ) : (
    <SkillEditor
      environmentId={environmentId}
      initial={"botDraft" in adding ? { name: "", description: "", files: [] } : adding}
      {...("botDraft" in adding
        ? {
            withBot: {
              draft: adding.botDraft,
              botName: botsById.get(adding.botDraft.botId)?.name ?? "",
            },
          }
        : {})}
      onClose={() => {
        setAdding(null);
        drafts.refresh();
      }}
      onSaved={(name) => {
        setAdding(null);
        void navigate({
          to: "/atelier/skills/$name",
          params: { name },
          search: { env: environmentId },
        });
      }}
    />
  );
}
