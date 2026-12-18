import { Devs } from "../../data/devs";
import { Plugin } from "../../interface";
import { IPluginOptionComponentProps, OptionType } from "../../types/types";
import * as React from "react";

function ChannelSelectorComponent({
  setValue,
  value,
  ReactLib,
}: IPluginOptionComponentProps) {
  void ReactLib;
  const plugin = window.__TEAMS_PLUGINS__?.[betterAppBar.name] as
    | BetterAppBarPlugin
    | undefined;
  const channels: Array<{ key: string; name: string }> =
    plugin?.availableChannels ?? [];
  const selected: string[] =
    Array.isArray(value) && value.length > 0
      ? value
      : channels.map((c: { key: string; name: string }) => c.key);

  if (channels.length === 0) {
    /** @jsx ReactLib.createElement */
    return (
      <p className="tbg-setting-description">
        No channels detected yet, enable the plugin first.
      </p>
    );
  }

  /** @jsx ReactLib.createElement */
  return (
    <div className="tbg-channel-selector">
      {channels.map(({ key, name }: { key: string; name: string }) => (
        <label
          key={key}
          className="tbg-channel-option"
          style={{
            display: "flex",
            gap: "6px",
            alignItems: "center",
            cursor: "pointer",
            padding: "4px 0",
          }}
        >
          <input
            type="checkbox"
            checked={selected.includes(key)}
            onChange={() => {
              const next = selected.includes(key)
                ? selected.filter((k: string) => k !== key)
                : [...selected, key];
              setValue(next);
            }}
          />{" "}
          {name}
        </label>
      ))}
    </div>
  );
}

type ReactElementLike = {
  key?: string | null;
  props?: Record<string, unknown> & { children?: unknown };
};

/** Tiles are the app bar entries: keyed elements with an elementRef prop */
function isTile(node: unknown): node is ReactElementLike {
  const el = node as ReactElementLike | null;
  return (
    !!el &&
    typeof el === "object" &&
    typeof el.key === "string" &&
    !!el.props &&
    "elementRef" in el.props
  );
}

/**
 * Looks for the app name in the tile's child props: an object whose id is the
 * tile key and that has a name. Falls back to the key.
 */
function findAppName(tile: ReactElementLike): string {
  const child = tile.props?.children as ReactElementLike | undefined;
  const candidates = Object.values(child?.props ?? {});
  for (const value of candidates) {
    const obj = value as Record<string, unknown> | null;
    if (!obj || typeof obj !== "object") continue;
    const name = obj.name ?? obj.displayName ?? obj.title;
    if (obj.id === tile.key && typeof name === "string") return name;
  }
  return String(tile.key);
}

interface BetterAppBarPlugin extends Plugin {
  availableChannels: Array<{ key: string; name: string }>;
  isVisible(key: string): boolean;
  filterAppBar(children: unknown): unknown;
}

const betterAppBar: BetterAppBarPlugin = {
  name: "BetterAppBar",
  description: "Shows only selected apps in the app bar.",
  author: Devs.LeonimusT,
  availableChannels: [] as Array<{ key: string; name: string }>,
  settingsDef: {
    selectedChannels: {
      type: OptionType.COMPONENT,
      component: ChannelSelectorComponent,
      default: [],
      restartNeeded: true,
    },
  },

  isVisible(key: string) {
    const selected: string[] = Array.isArray(this.settings?.selectedChannels)
      ? (this.settings.selectedChannels as string[])
      : [];
    // Show every app when nothing is explicitly selected
    return selected.length === 0 || selected.includes(key);
  },

  /**
   * children of the app bar tile list: Fragment > [ [], Fragment > [ tiles[], undefined ] ].
   * Walks the Fragments, records every tile for the settings, and returns a
   * copy with the hidden tiles removed (React elements are not mutated).
   */
  filterAppBar(children: unknown): unknown {
    const walk = (node: unknown, depth: number): unknown => {
      if (depth > 5 || node == null || typeof node !== "object") return node;

      if (Array.isArray(node)) {
        if (node.length > 0 && node.every(isTile)) {
          for (const tile of node) {
            const key = String(tile.key);
            if (!this.availableChannels.some((c) => c.key === key)) {
              this.availableChannels.push({ key, name: findAppName(tile) });
            }
          }
          return node.filter((tile) => this.isVisible(String(tile.key)));
        }
        let changed = false;
        const next = node.map((child) => {
          const result = walk(child, depth + 1);
          if (result !== child) changed = true;
          return result;
        });
        return changed ? next : node;
      }

      const el = node as ReactElementLike;
      if (!el.props || !("children" in el.props)) return node;
      const nextChildren = walk(el.props.children, depth + 1);
      if (nextChildren === el.props.children) return node;
      return { ...el, props: { ...el.props, children: nextChildren } };
    };

    try {
      return walk(children, 0);
    } catch (error) {
      console.error("[BetterAppBar] filter failed:", error);
      return children;
    }
  },

  patches: [
    {
      // Component wrapping the app bar tiles (it also renders their context menu)
      find: 'chunkName:"appbar-control-tilecontextmenu"',
      replacement: {
        match:
          /(\(\{tileContextMenu:[\w$]+,style:[\w$]+,children:([\w$]+)\},[\w$]+\)=>\{)/,
        replace: "$1$2=$self.filterAppBar($2);",
      },
    },
  ],
};

export default betterAppBar;
