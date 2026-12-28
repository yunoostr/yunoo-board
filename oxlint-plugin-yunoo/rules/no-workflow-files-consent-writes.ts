import { defineImportBan } from "../utils.ts";

export default defineImportBan({
  banned: /(?:^|\/)WorkflowFilesConsentWrites(?:\.ts)?$/u,
  description:
    "Keep the module that records a person's consent to run workflow files out of everything but the client RPC.",
  message:
    "Only the client RPC a person's session calls records that workflow files may run (ws.ts). Nothing an agent can reach may import WorkflowFilesConsentWrites: read the consent through WorkflowFilesConsent instead.",
});
