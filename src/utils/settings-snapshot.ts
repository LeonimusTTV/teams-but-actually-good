import { PluginStorageValue } from "../types/types";
import {
  getAllMainSettings,
  getAllPluginSettings,
  setMainSettings,
  setPluginSettings,
} from "./storage";

export type SettingsData = Record<string, Record<string, PluginStorageValue>>;

export interface SettingsSnapshot {
  format: "tbag-settings";
  version: 1;
  exportedAt: string;
  appVersion: string;
  data: SettingsData;
}

/** Main settings that describe this install, not user preferences */
const LOCAL_ONLY_MAIN_KEYS = ["firstTimeInjection", "lastSeenVersion"];
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export class SnapshotError extends Error {}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function getSettingsData(): Promise<SettingsData> {
  return getAllPluginSettings();
}

export async function buildSnapshot(appVersion: string): Promise<SettingsSnapshot> {
  return {
    format: "tbag-settings",
    version: 1,
    exportedAt: new Date().toISOString(),
    appVersion,
    data: await getSettingsData(),
  };
}

/**
 * Reads settings from an exported file or an API response.
 * Accepts a snapshot ({ format, data }), the API format ({ data }) and the raw
 * settings object (older exports). Throws a SnapshotError with a message that
 * can be shown to the user.
 */
export function parseSettings(input: unknown): SettingsData {
  let value = input;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      throw new SnapshotError("The file is not valid JSON.");
    }
  }

  if (!isPlainObject(value)) {
    throw new SnapshotError("Expected a JSON object.");
  }

  if ("format" in value && value.format !== "tbag-settings") {
    throw new SnapshotError(
      "This file is not a Teams but (actually) good settings export.",
    );
  }

  const data = "data" in value ? value.data : value;
  if (!isPlainObject(data)) {
    throw new SnapshotError("The settings are missing or invalid.");
  }

  const result: SettingsData = {};
  for (const [key, settings] of Object.entries(data)) {
    if (FORBIDDEN_KEYS.has(key)) continue;
    if (!isPlainObject(settings)) {
      throw new SnapshotError(`The settings of "${key}" are invalid.`);
    }
    result[key] = settings as Record<string, PluginStorageValue>;
  }

  if (Object.keys(result).length === 0) {
    throw new SnapshotError("There are no settings in this file.");
  }
  return result;
}

/**
 * Writes settings to storage, replacing the settings of every plugin present
 * in `data`. Plugins absent from `data` keep their settings. The install
 * specific keys of "main" (first run, last seen version) are kept.
 */
export async function applySettings(data: SettingsData): Promise<void> {
  for (const [key, value] of Object.entries(data)) {
    if (key === "main") {
      const current = await getAllMainSettings();
      const next: Record<string, PluginStorageValue> = { ...value };
      for (const localKey of LOCAL_ONLY_MAIN_KEYS) {
        if (localKey in current) next[localKey] = current[localKey];
        else delete next[localKey];
      }
      await setMainSettings(next);
    } else {
      await setPluginSettings(key, value);
    }
  }
}
