import { Plugin, pluginRegistry } from "../../interface";
import * as React from "react";
import { injectStyles } from "../../utils/styles";
import styles from "./index.css";
import cogwheelUrl from "../../svgs/cogwheel.svg";
import infoUrl from "../../svgs/info.svg";
import { updatePluginSettings } from "../../utils/storage";
import SettingModal from "./modal";
import { Devs } from "../../data/devs";
import { OptionType } from "../../types/types";
import Themes from "./themes";
import Testing from "./testing";
import Sync from "./sync";
import Diagnostics from "./diagnostics";
import createIcon from "../../utils/icon";
import { injectBrandStyles } from "../../styles/brand";
import { TBAG_VERSION } from "../../utils/plugin-health";

injectBrandStyles();
injectStyles(styles, "teams-but-good-settings");

function matchesSearch(plugin: Plugin, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return (
    plugin.name.toLowerCase().includes(q) ||
    (plugin.description ?? "").toLowerCase().includes(q)
  );
}

type TabElement = {
  key: string | null;
  ref?: unknown;
  props?: Record<string, unknown>;
  [key: string]: unknown;
};

type TabListProps = {
  "data-tid"?: string;
  selectedValue?: unknown;
  children?: unknown;
  [key: string]: unknown;
};

const PLUGIN_TAB = "plugin_settings";
const TEMPLATE_TAB = "general";

interface SettingsPluginType extends Plugin {
  addNewChildren(props: TabListProps): TabListProps;
  changeName(value: string): string;
  addCustomContent(ReactLib: typeof React): React.JSX.Element;
}

const settingsPlugin: SettingsPluginType = {
  name: "Settings",
  description: "Adds custom settings tabs to Teams settings panel",
  required: true,
  author: Devs.LeonimusT,
  settingsDef: {
    enableThemes: {
      type: OptionType.BOOLEAN,
      description: "Enable custom themes",
      default: true,
      restartNeeded: true,
    },
    enableTesting: {
      type: OptionType.BOOLEAN,
      description: "Enable testing section",
      default: true,
      restartNeeded: true,
    },
  },

  addNewChildren(props: TabListProps) {
    // TabList is a generic Fluent component, only touch the settings one
    if (props?.["data-tid"] !== "settings-list") {
      return props;
    }

    const children = props.children;
    if (!Array.isArray(children)) {
      return props;
    }

    const tabs = children as TabElement[];
    const isTab = (child: TabElement, value: string) =>
      child?.key === value ||
      Object.values(child?.props ?? {}).some((v) => v === value);

    if (tabs.some((child) => isTab(child, PLUGIN_TAB))) {
      return props;
    }

    const template = tabs.find((child) => isTab(child, TEMPLATE_TAB));
    if (!template?.props) {
      return props;
    }

    // Swap every prop that identifies the "general" tab (value, category, ...)
    const newProps: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(template.props)) {
      newProps[k] = v === TEMPLATE_TAB ? PLUGIN_TAB : v;
    }
    if ("isActive" in newProps) {
      newProps.isActive = props.selectedValue === PLUGIN_TAB;
    }

    const newChild: TabElement = {
      ...template,
      key: PLUGIN_TAB,
      ref: null,
      props: newProps,
    };

    return {
      ...props,
      children: [newChild, ...tabs],
    };
  },

  changeName(value: string) {
    if (value === "plugin_settings") {
      return "Teams but (actually) good Settings";
    }
    return value;
  },

  addCustomContent(ReactLib: typeof React) {
    const [needRestart, setNeedRestart] = ReactLib.useState(false);
    const [activePlugin, setActivePlugin] = ReactLib.useState<Plugin | null>(
      null,
    );
    const [search, setSearch] = ReactLib.useState("");
    const visiblePlugins = Object.values(pluginRegistry).filter((plugin) =>
      matchesSearch(plugin, search),
    );
    function handleCheckboxChange(checked: boolean, pluginName: string) {
      setNeedRestart(true);
      updatePluginSettings(pluginName, {
        enabled: checked,
      });
    }
    // We basically say that we wanna use ReactLib to create the elements instead of our React.
    /** @jsx ReactLib.createElement */
    return (
      <div>
        <div className="tbg-settings-hero">
          <span className="tbg-brand-title">Teams but</span>
          <span className="tbg-brand-pill">(actually)</span>
          <span className="tbg-brand-title">good</span>
          <span className="tbg-settings-version">v{TBAG_VERSION}</span>
        </div>
        <div className="tbg-container">
          <div className="tbg-section-header">
            <div className="tbg-default-display-flex">
              {createIcon(cogwheelUrl, ReactLib.createElement)}
              <span>Plugins</span>
            </div>
            <input
              className="tbg-input tbg-plugin-search"
              type="search"
              placeholder="Search plugins"
              aria-label="Search plugins"
              value={search}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                setSearch(e.target.value)
              }
            />
          </div>
          {visiblePlugins.length === 0 && (
            <p className="tbg-empty-state">No plugin matches "{search}".</p>
          )}
          <div className="tbg-plugin-container">
            {visiblePlugins.map((plugin) => (
              <div className="tbg-plugins-grid" key={plugin.name}>
                <div className="tbg-box-basic">
                  <div className="tbg-plugin-header">
                    <span className="tbg-plugin-name">{plugin.name}</span>
                    <div className="tbg-plugin-controls">
                      {plugin.settingsDef &&
                      Object.keys(plugin.settingsDef).length > 0 ? (
                        <button
                          className="tbg-cog-button"
                          aria-label="Plugin settings"
                          title="Configure plugin"
                          onClick={() => setActivePlugin(plugin)}
                        >
                          {createIcon(cogwheelUrl, ReactLib.createElement, "1em")}
                        </button>
                      ) : (
                        <button
                          className="tbg-cog-button"
                          aria-label="Plugin settings"
                          title="Configure plugin"
                          onClick={() => setActivePlugin(plugin)}
                        >
                          {createIcon(infoUrl, ReactLib.createElement, "1em")}
                        </button>
                      )}
                      <div
                        className={
                          "tbg-switch" +
                          (plugin.required ? " tbg-switch-disabled" : "")
                        }
                        role="switch"
                        tabIndex={0}
                        data-checked={String(
                          pluginRegistry[plugin.name]?.enable === true,
                        )}
                        onClick={(e: React.MouseEvent<HTMLDivElement>) => {
                          if (plugin.required) {
                            return;
                          }
                          const target = e.currentTarget;
                          const next = target.dataset.checked !== "true";
                          target.dataset.checked = String(next);
                          handleCheckboxChange(next, plugin.name);
                        }}
                        onKeyDown={(e: React.KeyboardEvent<HTMLDivElement>) => {
                          if (e.key === " " || e.key === "Enter") {
                            e.preventDefault();
                            e.currentTarget.click();
                          }
                        }}
                      >
                        <div className="tbg-switch__indicator">
                          <svg
                            fill="currentColor"
                            aria-hidden="true"
                            width="1em"
                            height="1em"
                            viewBox="0 0 20 20"
                            xmlns="http://www.w3.org/2000/svg"
                          >
                            <path
                              d="M10 2a8 8 0 1 0 0 16 8 8 0 0 0 0-16Z"
                              fill="currentColor"
                            ></path>
                          </svg>
                        </div>
                      </div>
                    </div>
                  </div>
                  <p className="tbg-plugin-description">{plugin.description}</p>
                </div>
              </div>
            ))}
          </div>
          {needRestart && (
            <div
              className="tbg-modal-footer"
              style={{
                border: "none",
                paddingRight: 0,
                paddingLeft: 0,
                paddingBottom: 0,
                paddingTop: "15px",
              }}
            >
              <button
                className="tbg-button-primary"
                onClick={() => window.location.reload()}
              >
                Restart Teams to apply changes
              </button>
            </div>
          )}
          {activePlugin && (
            <SettingModal
              ReactLib={ReactLib}
              plugin={activePlugin}
              onClose={() => setActivePlugin(null)}
              needRestart={needRestart}
              setNeedRestart={setNeedRestart}
            />
          )}
        </div>
        {Boolean(
          pluginRegistry[settingsPlugin.name]?.settings &&
          typeof pluginRegistry[settingsPlugin.name].settings?.enableThemes ===
            "boolean" &&
          pluginRegistry[settingsPlugin.name].settings?.enableThemes,
        ) && <Themes ReactLib={ReactLib} />}
        <Sync ReactLib={ReactLib} />
        <Diagnostics ReactLib={ReactLib} />
        {Boolean(
          pluginRegistry[settingsPlugin.name]?.settings &&
          typeof pluginRegistry[settingsPlugin.name].settings?.enableTesting ===
            "boolean" &&
          pluginRegistry[settingsPlugin.name].settings?.enableTesting,
        ) && <Testing ReactLib={ReactLib} />}
      </div>
    );
  },

  // Plugin patches
  patches: [
    {
      find: 'displayName="TabList',
      replacement: {
        match: /(forwardRef\(\(([\w$]+),[\w$]+\)=>\{)/,
        replace: "$1$2=$self.addNewChildren($2);",
      },
    },
    {
      find: "category content goes here",
      replacement: {
        match:
          /=>\(0,[\w$]+\.Y\)\("div",\{children:`\$\{[\w$]+\} category content goes here`\}\),([\w$]+=([\w$]+)\.memo)/,
        replace: "=>$self.addCustomContent($2),$1",
      },
    },
    {
      find: /\[[\w$]+\.[\w$]+\.AppDevicePermission\]:[\w$]+\.[\w$]+\.openAppDevicePermisssionSettings/,
      replacement: [
        {
          match:
            /(?<![\w$.])((?:\(0,[\w$]+\.[\w$]+\)\(\)|[\w$]+)\.stringTranslate\("framework",[\w$]+\))/g,
          replace: "$self.changeName($1)",
        },
        {
          match:
            /([\w$]+=(?:\(0,[\w$]+\.useCallback\)|[\w$]+\.useCallback)\(([\w$]+)=>\{)((?:const|let) [\w$]+=(?:!\([\w$]+===[\w$]+-1\)|[\w$]+!==[\w$]+-1))/,
          replace: "$1$2=$self.changeName($2);$3",
        },
        {
          match: /(\[[\w$]+\.[\w$]+\.TeamsLabs]:([\w$]+\.[\w$]+))/,
          replace: "$1,['plugin_settings']:$2",
        },
      ],
    },
    // to show the custom emojis, so user don't need to enable the custom emoji plugin
    {
      find: "?.emojiPickerConfigurationViewModel??{},[",
      replacement: {
        // \w doesn't match "$", but minified vars can be named "$"
        match: /=[\w$]+\|\|![\w$]+\|\|![\w$]+/,
        replace: "=false",
      },
    },
  ],
};

export default settingsPlugin;
