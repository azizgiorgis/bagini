export const MANUAL_RELEASES_URL: string;
export const CLEAR_DATA_ON_CLOSE_TIMEOUT_MS: number;
export const UPDATE_FORCE_QUIT_TIMEOUT_MS: number;
export const UPDATE_WINDOW_COMMANDS: readonly string[];
export const LINUX_TERMINAL_CANDIDATES: readonly string[];

export function buildManualDebInstallCommand(file: string): string;
export function parseNoNewPrivsFromProcStatus(procStatusText: string): boolean;
export function isPkexecSetuidBlockedError(error: unknown): boolean;
export function shouldFallbackToLinuxTerminal(
  error: unknown,
  options?: { noNewPrivs?: boolean; pkexecMissing?: boolean },
): boolean;
export function buildSystemdRunPkexecCommand(options: {
  systemdRunPath: string;
  pkexecPath: string;
  toolPath: string;
  toolArgs?: string[];
}): { command: string; args: string[] };
export function buildLinuxTerminalInstallCommand(options: {
  terminalName: string;
  terminalPath: string;
  file: string;
  noNewPrivs?: boolean;
  systemdRunPath?: string | null;
  env?: Record<string, string | undefined>;
}): { command: string; args: string[]; waitsForExit: boolean; viaSystemdRun: boolean } | null;

export function shouldPreventMainWindowCloseForClear(options: {
  quitting: boolean;
  quittingForUpdate: boolean;
  clearingForWindowClose: boolean;
  clearDataOnClose: boolean;
  openWindowCount: number;
}): boolean;

export function shouldDelayBeforeQuitForClear(options: {
  quittingForUpdate: boolean;
  clearDataOnClose: boolean;
}): boolean;

export function shouldBypassBeforeUnload(options: {
  quitting: boolean;
  quittingForUpdate: boolean;
}): boolean;

export interface InstallUpdateGuard {
  isActive(): boolean;
  tryAcquire(): boolean;
  release(): void;
}

export function createInstallUpdateGuard(): InstallUpdateGuard;
export function shouldRetryWithAptFix(error: unknown): boolean;
export function summarizeLinuxInstallError(
  error: unknown,
  toolName?: string,
  options?: { noNewPrivs?: boolean },
): {
  toolName: string;
  code: string;
  hint: string;
  stderrSummary: string;
  stdoutSummary: string;
  detail: string;
};
export function formatLinuxInstallErrorMessage(
  error: unknown,
  manualInstallCommand: string,
  toolName?: string,
  options?: { noNewPrivs?: boolean },
): string;

export function resolveLinuxInstallMode(options: {
  platform: string;
  appImageEnv?: string;
  downloadedFile?: string;
}): 'native' | 'appimage' | 'deb';
export function resolveDevUpdateFeedUrl(isPackaged: boolean, envUrl: string | undefined): string | null;

export function canSenderInvokeCommand(
  senderKind: string | null | undefined,
  command: string,
  capabilities: Record<string, ReadonlySet<string>>,
): boolean;

export function formatBytes(bytes: number): string;
export function formatSpeed(bytesPerSecond: number): string;
export function stripReleaseNotesMarkup(raw: string | Array<{ note?: string; version?: string }> | null | undefined): string;
export function extractReleaseNoteItems(raw: string | Array<{ note?: string; version?: string }> | null | undefined, maxItems?: number): string[];

export interface UpdateWindowAction {
  label: string;
  command: string;
  args?: Record<string, unknown>;
}

export interface UpdateWindowView {
  titleText: string;
  descriptionText: string;
  currentVersionText: string;
  targetVersionText: string;
  showProgress: boolean;
  percent: number;
  sizeText: string;
  speedText: string;
  showChangelog: boolean;
  changelogItems: string[];
  showError: boolean;
  errorMessage: string;
  primaryAction: UpdateWindowAction | null;
  secondaryAction: UpdateWindowAction | null;
}

export function buildUpdateWindowView(
  state: string,
  data?: {
    version?: string;
    currentVersion?: string;
    releaseNotes?: string | Array<{ note?: string; version?: string }> | null;
    percent?: number;
    transferred?: number;
    total?: number;
    bytesPerSecond?: number;
    message?: string;
    canCopyManualCommand?: boolean;
  },
  tr?: boolean,
): UpdateWindowView;
