import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthSourceControlWriteScope,
  EnvironmentId,
  authScopeResponse,
  type AuthSessionState,
  type ServerConfig,
} from "@yunoo/contracts";

import {
  BearerConnectionCredential,
  BearerConnectionProfile,
  BearerConnectionRegistration,
} from "../connection/catalog.ts";
import {
  BearerConnectionTarget,
  type ConnectionTarget,
  type PreparedConnection,
} from "../connection/model.ts";

/**
 * The environment that lives in the app: sample bots and chats anyone can try without a machine.
 * It is saved like any other environment, and the connection driver answers it from memory.
 */
export const DEMO_ENVIRONMENT_ID = EnvironmentId.make("yunoo-demo");
// `.invalid` never resolves, so nothing that reads this address can leave the device.
const DEMO_HTTP_BASE_URL = "https://demo.yunoo.invalid";
const DEMO_CONNECTION_ID = `demo:${DEMO_ENVIRONMENT_ID}`;

export const isDemoEnvironment = (environmentId: string) => environmentId === DEMO_ENVIRONMENT_ID;

export function demoRegistration(label: string) {
  return new BearerConnectionRegistration({
    target: new BearerConnectionTarget({
      environmentId: DEMO_ENVIRONMENT_ID,
      label,
      connectionId: DEMO_CONNECTION_ID,
    }),
    profile: new BearerConnectionProfile({
      connectionId: DEMO_CONNECTION_ID,
      environmentId: DEMO_ENVIRONMENT_ID,
      label,
      httpBaseUrl: DEMO_HTTP_BASE_URL,
      wsBaseUrl: "wss://demo.yunoo.invalid",
    }),
    credential: new BearerConnectionCredential({ token: "demo" }),
  });
}

export function demoPreparedConnection(target: ConnectionTarget): PreparedConnection {
  return {
    environmentId: target.environmentId,
    label: target.label,
    httpBaseUrl: DEMO_HTTP_BASE_URL,
    socketUrl: "wss://demo.yunoo.invalid/ws",
    httpAuthorization: null,
    target,
  };
}

export const DEMO_AUTH: ServerConfig["auth"] = {
  policy: "remote-reachable",
  bootstrapMethods: ["one-time-token"],
  sessionMethods: ["bearer-access-token"],
  sessionCookieName: "yunoo_session",
};

/** An absent capability hides the pages and the buttons that need it. */
export const DEMO_CAPABILITIES: ServerConfig["environment"]["capabilities"] = {
  repositoryIdentity: false,
  automationProposals: true,
};

/** The demo grants what its scenario answers: tasks, decisions and merging its pull request. */
export const DEMO_SESSION_STATE: AuthSessionState = {
  authenticated: true,
  auth: DEMO_AUTH,
  ...authScopeResponse([
    AuthOrchestrationReadScope,
    AuthOrchestrationOperateScope,
    AuthSourceControlWriteScope,
  ]),
  sessionMethod: "bearer-access-token",
};
