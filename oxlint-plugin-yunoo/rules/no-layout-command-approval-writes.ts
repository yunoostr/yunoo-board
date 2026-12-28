import { defineImportBan } from "../utils.ts";

export default defineImportBan({
  banned: /(?:^|\/)LayoutCommandApprovalWrites(?:\.ts)?$/u,
  description:
    "Keep the module that records worktree layout command approvals out of everything but the client RPC.",
  message:
    "Only the client RPC a person's session calls records an approval of a project's worktree layout command (ws.ts). Nothing an agent can reach may import LayoutCommandApprovalWrites: read approvals through LayoutCommandApprovals instead.",
});
