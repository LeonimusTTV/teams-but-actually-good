import { beforeEach, describe, expect, test } from "bun:test";

// Minimal localStorage for the storage helpers
class MemoryStorage {
  private items = new Map<string, string>();
  get length() {
    return this.items.size;
  }
  key(i: number) {
    return [...this.items.keys()][i] ?? null;
  }
  getItem(k: string) {
    return this.items.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    this.items.set(k, String(v));
  }
  removeItem(k: string) {
    this.items.delete(k);
  }
  clear() {
    this.items.clear();
  }
}
(globalThis as unknown as { localStorage: MemoryStorage }).localStorage =
  new MemoryStorage();

const { applySettings, buildSnapshot, parseSettings, SnapshotError } =
  await import("./settings-snapshot");
const storage = await import("./storage");

beforeEach(() => localStorage.clear());

describe("parseSettings", () => {
  test("accepts an export, the API format and a raw object", () => {
    const data = { main: { theme: "dark" }, CopyMessage: { enabled: true } };
    expect(parseSettings({ format: "tbag-settings", version: 1, data })).toEqual(data);
    expect(parseSettings({ data })).toEqual(data);
    expect(parseSettings(data)).toEqual(data);
    expect(parseSettings(JSON.stringify({ data }))).toEqual(data);
  });

  test("rejects invalid input with a readable error", () => {
    expect(() => parseSettings("{oops")).toThrow(SnapshotError);
    expect(() => parseSettings([])).toThrow("Expected a JSON object.");
    expect(() => parseSettings({ format: "other", data: {} })).toThrow(
      SnapshotError,
    );
    expect(() => parseSettings({ data: { main: [] } })).toThrow(
      'The settings of "main" are invalid.',
    );
    expect(() => parseSettings({ data: {} })).toThrow(
      "There are no settings in this file.",
    );
  });

  test("drops prototype keys", () => {
    const parsed = parseSettings(
      '{"data": {"__proto__": {"polluted": true}, "main": {}}}',
    );
    expect(Object.keys(parsed)).toEqual(["main"]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

describe("snapshot round trip", () => {
  test("export then import restores the settings", async () => {
    await storage.setMainSettings({ theme: "custom", customCss: "a{}" });
    await storage.setPluginSettings("CopyMessage", { enabled: false });
    const snapshot = await buildSnapshot("1.2.3");
    expect(snapshot.appVersion).toBe("1.2.3");

    localStorage.clear();
    await applySettings(parseSettings(JSON.stringify(snapshot)));

    expect(await storage.getMainSetting("theme")).toBe("custom");
    expect(await storage.getPluginSetting("CopyMessage", "enabled")).toBe(false);
  });

  test("keeps the install specific keys and other plugins", async () => {
    await storage.setMainSettings({ firstTimeInjection: false, lastSeenVersion: "1.0.0", theme: "a" });
    await storage.setPluginSettings("Untouched", { enabled: true });

    await applySettings({
      main: { theme: "b", lastSeenVersion: "0.1.0" },
      CopyMessage: { enabled: true },
    });

    expect(await storage.getAllMainSettings()).toEqual({
      theme: "b",
      firstTimeInjection: false,
      lastSeenVersion: "1.0.0",
    });
    expect(await storage.getPluginSetting("Untouched", "enabled")).toBe(true);
  });

  test("the sync token is never exported", async () => {
    storage.setAuthToken("secret-token");
    await storage.setPluginSettings("CopyMessage", { enabled: true });
    const snapshot = await buildSnapshot("1.0.0");
    expect(JSON.stringify(snapshot)).not.toContain("secret-token");
    expect(storage.getAuthToken()).toBe("secret-token");
  });
});
