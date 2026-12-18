import React from "react";
import infoUrl from "../../svgs/info.svg";
import { Plugin, pluginRegistry } from "../../interface";
import createIcon from "../../utils/icon";
import { notify } from "../../utils/notifications";
import { getPatchStatuses, isReplacementBroken } from "../../utils/patcher";
import {
  TBAG_VERSION,
  copyDebugReport,
  getPlatform,
  getPluginErrors,
  openBugReport,
} from "../../utils/plugin-health";

type Tone = "ok" | "neutral" | "warning" | "error";

function getPluginStatus(plugin: Plugin): {
  label: string;
  tone: Tone;
  details: string[];
} {
  if (!plugin.enable) return { label: "Disabled", tone: "neutral", details: [] };

  const statuses = getPatchStatuses().filter((s) => s.plugin === plugin.name);
  const broken = statuses.filter(isReplacementBroken);
  const errors = getPluginErrors().filter((e) => e.plugin === plugin.name);

  if (broken.length > 0) {
    return {
      label: "Broken",
      tone: "error",
      details: broken.map(
        (s) =>
          `Patch ${s.find} → ${s.match}: ` +
          (s.errors[0] ?? "the code to replace was not found"),
      ),
    };
  }
  if (errors.length > 0) {
    return {
      label: `${errors.length} error${errors.length > 1 ? "s" : ""}`,
      tone: "warning",
      details: errors.map((e) => `${e.context}: ${e.message}`),
    };
  }
  if (plugin.patches.length > 0 && statuses.length === 0) {
    // Teams loads its code lazily: the patched feature was not opened yet
    return { label: "Waiting", tone: "neutral", details: [] };
  }
  return { label: "OK", tone: "ok", details: [] };
}

export default function Diagnostics({ ReactLib }: { ReactLib: typeof React }) {
  void ReactLib;
  // Statuses change while Teams loads modules: allow a manual refresh
  const [, setRefresh] = ReactLib.useState(0);

  const plugins = Object.values(pluginRegistry);

  const handleCopy = async () => {
    if (await copyDebugReport()) {
      notify.success(
        "Debug report copied",
        "Paste it in your bug report. It contains no settings or messages.",
      );
    } else {
      notify.error(
        "Couldn't copy the debug report",
        "Your browser blocked access to the clipboard.",
      );
    }
  };

  /** @jsx ReactLib.createElement */
  return (
    <div className="tbg-container">
      <div className="tbg-default-display-flex">
        {createIcon(infoUrl, ReactLib.createElement)}
        <span>Diagnostics</span>
      </div>
      <p className="tbg-diagnostics-meta">
        v{TBAG_VERSION} · {getPlatform()} · {location.hostname}
      </p>
      <ul className="tbg-diagnostics-list">
        {plugins.map((plugin) => {
          const status = getPluginStatus(plugin);
          return (
            <li key={plugin.name} className="tbg-diagnostics-item">
              <div className="tbg-diagnostics-row">
                <span className="tbg-diagnostics-name">{plugin.name}</span>
                <span
                  className={`tbg-status-pill tbg-status-${status.tone}`}
                >
                  {status.label}
                </span>
              </div>
              {status.details.map((detail, i) => (
                <code key={i} className="tbg-diagnostics-detail">
                  {detail}
                </code>
              ))}
            </li>
          );
        })}
      </ul>
      <p className="tbg-diagnostics-hint">
        "Waiting" means the part of Teams this plugin changes has not been
        opened yet.
      </p>
      <div className="tbg-plugin-container">
        <button className="tbg-button-primary" onClick={() => openBugReport()}>
          Report a bug
        </button>
        <button className="tbg-button-secondary" onClick={handleCopy}>
          Copy debug report
        </button>
        <button
          className="tbg-button-secondary"
          onClick={() => setRefresh((n) => n + 1)}
        >
          Refresh
        </button>
      </div>
    </div>
  );
}
