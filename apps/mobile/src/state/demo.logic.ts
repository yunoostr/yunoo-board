import { demoAnswers, isDemoEnvironment } from "@yunoo/client-runtime/connection";

/**
 * The pages the demo has nothing to show on. Whatever opens one asks `isHiddenInDemo` or
 * `useHiddenInDemo` first, and leaves its row out: `demoScreens.test.ts` checks both.
 */
export const HIDDEN_IN_DEMO = [
  "AddProject",
  "AddProjectDestination",
  "Atelier",
  "AtelierGithub",
  "GitBranches",
  "GitOverview",
  "ListIssues",
  "NewBot",
  "NewBotPage",
  "NewTaskFile",
  "SettingsEnvironmentMaintenance",
  "SettingsEnvironmentSourceControl",
  "SettingsIssueTracker",
  "SettingsProjectOverview",
  "SettingsProviderAccounts",
  "SettingsScheduledTasks",
  "SettingsSourceControlProvider",
  "SettingsThreads",
  "SettingsUsage",
  "SettingsVault",
  "SettingsWorktrees",
  "ThreadFile",
  "ThreadFiles",
  "ThreadReview",
  "ThreadTerminal",
] as const satisfies ReadonlyArray<keyof ReactNavigation.RootParamList>;

const hidden: ReadonlySet<string> = new Set(HIDDEN_IN_DEMO);

/** Whether a page about this environment is left out: a real one shows them all. */
export const isHiddenInDemo = (environmentId: string, page: string) =>
  isDemoEnvironment(environmentId) && hidden.has(page);

/**
 * Whether what sends this request is offered here: the demo leaves out what it does not answer.
 * For a control that a real environment shows whatever the rights of its connection.
 */
export const isAnsweredHere = (environmentId: string, method: string) =>
  !isDemoEnvironment(environmentId) || demoAnswers(method);

/** Whether a message can carry a photo or a file: the demo has nowhere to upload one. */
export const takesAttachments = (environmentId: string) => !isDemoEnvironment(environmentId);

/** Whether the demo is all this phone has: one real environment beside it brings every page back. */
export const hasOnlyDemo = (
  environments: ReadonlyArray<{ readonly environmentId: string; readonly isEnabled: boolean }>,
) => {
  const enabled = environments.filter((environment) => environment.isEnabled);
  return (
    enabled.length > 0 &&
    enabled.every((environment) => isDemoEnvironment(environment.environmentId))
  );
};

/** Whether a list that is about every environment leaves this page out. */
export const isLeftOutOfList = (onlyDemo: boolean, page: string) => onlyDemo && hidden.has(page);
