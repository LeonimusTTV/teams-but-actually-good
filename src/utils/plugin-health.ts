import { version } from "../../package.json";
import { pluginRegistry } from "../interface";
import {
  getBrokenPlugins,
  getPatchStatuses,
  isReplacementBroken,
  onPatchStatusChange,
  ReplacementStatus,
} from "./patcher";
import { NotificationAction, notify } from "./notifications";
import { onStorageError, updatePluginSettings } from "./storage";

export const TBAG_VERSION = version;
export const REPO_URL = "https://github.com/LeonimusTTV/teams-but-actually-good";
export const DOCS_URL = "https://docs.teamsbutactuallygood.dev";

/** Delay without new patch failures before warning about broken plugins */
const BROKEN_CHECK_DELAY = 15_000;
const MAX_ERRORS = 50;

export interface PluginErrorEntry {
  plugin: string;
  context: string;
  message: string;
  time: string;
}

const pluginErrors: PluginErrorEntry[] = [];
const notifiedBroken = new Set<string>();
let brokenCheckTimer: ReturnType<typeof setTimeout> | undefined;
let monitorStarted = false;

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

export function getPluginErrors(): readonly PluginErrorEntry[] {
  return pluginErrors;
}

export function getPlatform(): string {
  if ("__TAURI__" in window) return "Desktop app (Tauri)";
  const ua = navigator.userAgent;
  if (ua.includes("Firefox/")) return "Browser extension - Firefox";
  if (ua.includes("Chrome/") || ua.includes("Chromium/"))
    return "Browser extension - Chromium";
  if (ua.includes("Safari/")) return "Browser extension - Safari";
  return "Unknown";
}

/**
 * Plugin names, states and patch statuses. No setting values: they can hold
 * personal data (names, emojis...) and this report is meant to be posted
 * in a public issue.
 */
export function buildDebugReport(): string {
  const report = {
    version: TBAG_VERSION,
    platform: getPlatform(),
    userAgent: navigator.userAgent,
    hostname: location.hostname,
    date: new Date().toISOString(),
    plugins: Object.values(pluginRegistry).map((plugin) => ({
      name: plugin.name,
      enabled: plugin.enable === true,
      required: plugin.required === true,
    })),
    patches: getPatchStatuses().map((status) => ({
      ...status,
      broken: isReplacementBroken(status),
    })),
    errors: pluginErrors,
  };
  return JSON.stringify(report, null, 2);
}

export async function copyDebugReport(): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(buildDebugReport());
    return true;
  } catch (error) {
    console.error("[Health] Could not copy the debug report:", error);
    return false;
  }
}

/**
 * Copies the debug report and opens a pre-filled bug report on GitHub.
 * The report is not put in the URL: it can be longer than GitHub accepts.
 */
export async function openBugReport(problem = ""): Promise<void> {
  const copied = await copyDebugReport();
  const params = new URLSearchParams({
    template: "bug_report.yml",
    version: TBAG_VERSION,
    problem:
      problem +
      (copied
        ? "\n\nDebug report (copied to your clipboard by the extension, paste it here):\n\n"
        : ""),
  });
  window.open(`${REPO_URL}/issues/new?${params}`, "_blank")?.focus();
}

/** Persistent notification with a "Restart Teams" button */
export function notifyRestartNeeded(title: string, message: string): void {
  notify.info(title, message, {
    duration: 0,
    dedupeKey: "restart-needed",
    actions: [
      {
        label: "Restart Teams",
        primary: true,
        onClick: () => window.location.reload(),
      },
    ],
  });
}

export function disablePlugin(pluginName: string): void {
  updatePluginSettings(pluginName, { enabled: false });
  notifyRestartNeeded(
    "Plugin disabled",
    `Restart Teams to finish disabling "${pluginName}".`,
  );
}

function pluginActions(
  pluginName: string,
  problem: string,
): NotificationAction[] {
  const actions: NotificationAction[] = [];
  const plugin = pluginRegistry[pluginName];
  if (plugin && !plugin.required) {
    actions.push({
      label: "Disable plugin",
      onClick: () => disablePlugin(pluginName),
    });
  }
  actions.push({
    label: "Report",
    primary: true,
    onClick: () => openBugReport(problem),
  });
  return actions;
}

/**
 * Records an error thrown by a plugin and tells the user about it, with
 * buttons to disable the plugin or report the problem.
 */
export function reportPluginError(
  pluginName: string,
  context: string,
  error: unknown,
  options: { title?: string; message?: string; notify?: boolean } = {},
): void {
  const message = errorMessage(error);
  console.error(`[${pluginName}] ${context}:`, error);

  pluginErrors.push({
    plugin: pluginName,
    context,
    message,
    time: new Date().toISOString(),
  });
  if (pluginErrors.length > MAX_ERRORS) pluginErrors.shift();

  if (options.notify === false) return;

  notify.error(
    options.title ?? `"${pluginName}" ran into an error`,
    options.message ?? `${context}: ${message}`,
    {
      dedupeKey: `plugin-error:${pluginName}:${context}`,
      actions: pluginActions(
        pluginName,
        `The plugin "${pluginName}" failed (${context}): ${message}`,
      ),
    },
  );
}

function describeBroken(statuses: ReplacementStatus[]): string {
  return statuses
    .map(
      (s) =>
        `- find ${s.find}, match ${s.match}` +
        (s.errors.length ? ` (error: ${s.errors[0]})` : " (no effect)"),
    )
    .join("\n");
}

function checkBrokenPlugins() {
  for (const [pluginName, statuses] of getBrokenPlugins()) {
    if (notifiedBroken.has(pluginName)) continue;
    notifiedBroken.add(pluginName);

    notify.warning(
      `"${pluginName}" might be broken`,
      "Teams probably changed the code this plugin modifies after an update, so some of its features may not work until the plugin is updated.",
      {
        dedupeKey: `plugin-broken:${pluginName}`,
        actions: pluginActions(
          pluginName,
          `The plugin "${pluginName}" seems broken, these patches could not be applied:\n${describeBroken(statuses)}`,
        ),
      },
    );
  }
}

/**
 * Watches patch results and storage errors. Call once, as early as possible.
 *
 * Teams loads its modules lazily, so a patch that has not matched anything
 * yet is not reported: its module may simply not be loaded. Only patches that
 * found their module but could not be applied on any of them are reported,
 * once no new failure came in for a while.
 */
export function startPluginHealthMonitor(): void {
  if (monitorStarted) return;
  monitorStarted = true;

  onPatchStatusChange((status) => {
    if (!isReplacementBroken(status)) return;
    if (brokenCheckTimer) clearTimeout(brokenCheckTimer);
    brokenCheckTimer = setTimeout(checkBrokenPlugins, BROKEN_CHECK_DELAY);
  });

  onStorageError((operation, error) => {
    notify.error(
      "Couldn't save your settings",
      `${operation} failed: ${errorMessage(error)}. The browser storage may be full or blocked.`,
      { dedupeKey: "storage-error" },
    );
  });
}
