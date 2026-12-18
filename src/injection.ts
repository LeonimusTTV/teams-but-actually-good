import easyLogger from "./utils/easy-logger";
import { AnyModuleFactory } from "./types/modules";
import {
  SYM_IS_PROXIED_FACTORY,
  SYM_ORIGINAL_FACTORY,
  WebpackRequire,
  PatchedModuleFactory,
  pluginRegistry,
} from "./interface";
import PluginLoader from "./utils/plugin-loader";
import ThemeLoader from "./utils/theme-loader";
import { themeManager } from "./utils/themes";
import { notify } from "./utils/notifications";
import { getMainSetting, setMainSetting } from "./utils/storage";
import { isSupportedTeamsHostname } from "./utils/teams-hostnames";
import { applyPatches } from "./utils/patcher";
import {
  DOCS_URL,
  REPO_URL,
  TBAG_VERSION,
  reportPluginError,
  startPluginHealthMonitor,
} from "./utils/plugin-health";

document.documentElement?.setAttribute("data-tbg-injection", "booting");

easyLogger("info", "Booting up...");

// Before plugins and patches, so no failure is missed
startPluginHealthMonitor();

ThemeLoader().then((success) => {
  if (success) {
    easyLogger("info", "Themes loaded successfully");
  } else {
    easyLogger("error", "Something went wrong when loading themes");
  }
});
// Load all plugins dynamically
PluginLoader().then((success) => {
  if (success) {
    easyLogger("info", "All plugins loaded successfully");
  } else {
    easyLogger("error", "Something went wrong when loading plugins");
  }
});

const teamsWindow = window;

// trusted type manipulation (Required for eval() to work with CSP)
let stolenPolicy: TrustedTypePolicy | null = null;

if (teamsWindow.trustedTypes && teamsWindow.trustedTypes.createPolicy) {
  const originalCreatePolicy = teamsWindow.trustedTypes.createPolicy.bind(
    teamsWindow.trustedTypes,
  );

  // we pick a highly-privileged policy name from microsoft's own hardcoded whitelist
  const targetPolicyName = "@msteams/frameworks-loader#load-build-chunk";

  try {
    // basically here we have godmode
    stolenPolicy = originalCreatePolicy(targetPolicyName, {
      createScript: (s: string) => s,
      createScriptURL: (s: string) => s,
      createHTML: (s: string) => s,
    });

    // Expose for internal extension use (e.g. CodeMirror needs a TrustedScript policy)
    teamsWindow.__tbg_trusted_policy = stolenPolicy ?? undefined;
    // Expose nonce lazily so plugins can inject inline scripts past CSP.
    // Defined as a getter so it resolves at read-time, not at policy-steal time.
    Object.defineProperty(teamsWindow, "__tbg_csp_nonce", {
      get: () => getCspNonce(),
      configurable: true,
      enumerable: false,
    });

    // trap the browser's createPolicy function
    teamsWindow.trustedTypes.createPolicy = function (
      name: string,
      rules?: TrustedTypePolicyOptions,
    ) {
      if (name === targetPolicyName) {
        easyLogger("info", `Teams requested ${name}. Handing over our policy`);
        return stolenPolicy!;
      }
      return originalCreatePolicy(name, rules);
    };
  } catch (error) {
    easyLogger("error", "Failed to hijack Trusted Types:", error as string);
  }
}

let wreq: WebpackRequire | null = null;
const allWebpackInstances = new Set<WebpackRequire>();
const patchedModules = new Set<PropertyKey>();
let cachedNonce: string | undefined = undefined;

const define: typeof Reflect.defineProperty = (target, p, attributes) => {
  if (Object.prototype.hasOwnProperty.call(attributes, "value")) {
    attributes.writable = true;
  }

  return Reflect.defineProperty(target, p, {
    configurable: true,
    enumerable: true,
    ...attributes,
  });
};

function logger(level: "info" | "warn" | "error", ...args: string[]) {
  const prefix = "[TeamsPatcher]";
  console[level](prefix, ...args);
}

function getCspNonce(): string | undefined {
  if (cachedNonce) return cachedNonce;

  // Priority 1: document.currentScript — when the Function.prototype.m setter fires
  // we are synchronously inside the Teams bundle execution, so currentScript still
  // points to its <script nonce="…"> element before Firefox hides the attribute.
  const current = document.currentScript as HTMLScriptElement | null;
  if (current?.nonce) {
    cachedNonce = current.nonce;
    logger("info", `Found CSP nonce from currentScript: ${cachedNonce}`);
    return cachedNonce;
  }

  // Priority 2: scan already-inserted scripts (works on Chrome; may fail on Firefox
  // after nonce-hiding clears the attribute, but try anyway as a fallback).
  const scripts = document.getElementsByTagName("script");
  for (let i = 0; i < scripts.length; i++) {
    if (scripts[i].nonce) {
      cachedNonce = scripts[i].nonce;
      logger("info", `Found CSP nonce: ${cachedNonce}`);
      return cachedNonce;
    }
  }

  logger("warn", "No CSP nonce found in document");
  return undefined;
}

// Firefox hides the nonce attribute shortly after a script executes, making
// element.nonce unreliable when scanned later. Capture it the moment the first
// <script nonce="…"> element is inserted — before any hiding can occur.
{
  const nonceCapture = new MutationObserver((mutations) => {
    if (cachedNonce) {
      nonceCapture.disconnect();
      return;
    }
    for (const mutation of mutations) {
      for (const node of mutation.addedNodes) {
        if (node instanceof HTMLScriptElement && node.nonce) {
          cachedNonce = node.nonce;
          logger(
            "info",
            `Captured CSP nonce early via MutationObserver: ${cachedNonce}`,
          );
          nonceCapture.disconnect();
          return;
        }
      }
    }
  });
  nonceCapture.observe((document.documentElement ?? document) as Element, {
    childList: true,
    subtree: true,
  });
}

// Hook Function.prototype.m to intercept webpack module registry initialization
define(Function.prototype, "m", {
  enumerable: false,

  set(this: WebpackRequire, originalModules: WebpackRequire["m"]) {
    define(this, "m", { value: originalModules });

    // Validate this is a legitimate webpack instance
    const { stack } = new Error();
    if (!stack?.includes("http") || stack.match(/at \d+? \(/)) {
      return;
    }

    const fileName = stack.match(/\/([^/]+\.js)/)?.[1];
    logger(
      "info",
      "Potential webpack instance detected" +
        (fileName ? ` in ${fileName}` : ""),
    );

    // Filter out non-Teams webpack instances
    if (
      fileName &&
      ["sentry", "devtools"].some((name) =>
        fileName.toLowerCase().includes(name),
      )
    ) {
      logger("info", "Skipping non-Teams webpack instance:", fileName);
      return;
    }

    const patchThisInstance = () => {
      logger(
        "info",
        "Patching webpack instance" + (fileName ? ` from ${fileName}` : ""),
      );
      allWebpackInstances.add(this);

      // Initialize wreq if this is the first instance
      if (wreq == null && this.c != null) {
        logger("info", "Initializing main WebpackRequire reference");
        // eslint-disable-next-line @typescript-eslint/no-this-alias
        wreq = this;
      }

      // Proxy existing module factories
      for (const moduleId in originalModules) {
        proxyModuleFactory(
          originalModules,
          moduleId,
          originalModules[moduleId],
        );
      }

      // Create proxy to intercept future factory additions
      const proxiedModuleFactories = new Proxy(originalModules, {
        set: (target, moduleId, factory, receiver) => {
          return proxyModuleFactory(target, moduleId, factory, receiver);
        },
      });

      define(this, "m", { value: proxiedModuleFactories });

      // Override defineExports to make exports configurable (useful for advanced patching)
      if (this.d) {
        this.d = function (exports, definition) {
          for (const key in definition) {
            if (
              Object.prototype.hasOwnProperty.call(definition, key) &&
              !Object.prototype.hasOwnProperty.call(exports, key)
            ) {
              Object.defineProperty(exports, key, {
                enumerable: true,
                configurable: true,
                get: definition[key],
              });
            }
          }
        };
      }
    };
    patchThisInstance();
  },
});

function proxyModuleFactory(
  moduleFactories: Record<PropertyKey, AnyModuleFactory>,
  moduleId: PropertyKey,
  factory: AnyModuleFactory,
  receiver?: any,
): boolean {
  // Wrap the factory in a proxy that patches lazily on first call
  const proxiedFactory = new Proxy(factory, {
    apply(target, thisArg, argArray) {
      // Check if already patched
      if ((target as PatchedModuleFactory)[SYM_ORIGINAL_FACTORY] != null) {
        return runPatchedFactory(
          target as PatchedModuleFactory,
          thisArg,
          argArray as [module: any, exports: any, require: any],
        );
      }

      // Patch the factory now (lazy patching)
      const patchedFactory = patchFactory(moduleId, target);
      return runPatchedFactory(
        patchedFactory,
        thisArg,
        argArray as [module: any, exports: any, require: any],
      );
    },

    get(target, p, receiver) {
      if (p === SYM_IS_PROXIED_FACTORY) {
        return true;
      }

      const originalFactory = (target as any)[SYM_ORIGINAL_FACTORY] ?? target;

      if (p === "toString") {
        return originalFactory.toString.bind(originalFactory);
      }

      return Reflect.get(target, p, receiver);
    },
  });

  return Reflect.set(moduleFactories, moduleId, proxiedFactory, receiver);
}

/**
 * Evaluates patched module code. CSP blocks eval(), so the code is injected
 * as a script element carrying Teams' nonce and our Trusted Types policy.
 */
function evaluateFactory(code: string, moduleId: PropertyKey): AnyModuleFactory {
  const globalVarName = `__TEAMS_PATCHED_${String(moduleId).replace(/[^a-zA-Z0-9]/g, "_")}__`;
  const errorVarName = `${globalVarName}_ERROR`;
  // Wrap in parens to ensure correct operator precedence: (0,function) assigns the function, not 0
  const patchedSource = `
try {
  window.${globalVarName} = (${code});
} catch (e) {
  window.${errorVarName} = e;
  console.error('[TeamsPatcher] Script execution error:', e);
}
//# sourceURL=webpack-module-${String(moduleId)}-patched`;

  const script = document.createElement("script");

  // Get CSP nonce (required for inline scripts)
  const nonce = getCspNonce();
  if (nonce) {
    script.nonce = nonce;
  }

  // Use Trusted Types policy if available
  script.textContent = stolenPolicy
    ? (stolenPolicy.createScript(patchedSource) as unknown as string)
    : patchedSource;

  document.head.appendChild(script);
  document.head.removeChild(script); // Clean up immediately

  const win = window as unknown as Record<string, unknown>;
  const execError = win[errorVarName] as { message?: string } | undefined;
  const factory = win[globalVarName] as AnyModuleFactory | undefined;
  delete win[errorVarName];
  delete win[globalVarName];

  if (execError) {
    throw new Error(
      `Script execution failed: ${execError.message || String(execError)}`,
    );
  }
  if (typeof factory !== "function") {
    // Happens when the script was blocked (CSP) or never ran
    throw new Error("Patched script did not produce a factory");
  }
  return factory;
}

/**
 * Apply the patches of every enabled plugin to a module factory
 */
function patchFactory(
  moduleId: PropertyKey,
  originalFactory: AnyModuleFactory,
): PatchedModuleFactory {
  const allPatches = Object.values(pluginRegistry).flatMap((plugin) =>
    plugin.patches && plugin.enable !== false ? plugin.patches : [],
  );

  const { factory, wasPatched } = applyPatches(
    moduleId,
    originalFactory,
    allPatches,
    evaluateFactory,
  );

  // Mark the factory as patched
  (factory as PatchedModuleFactory)[SYM_ORIGINAL_FACTORY] = originalFactory;

  if (wasPatched) {
    patchedModules.add(moduleId);
  }

  return factory as PatchedModuleFactory;
}

function runPatchedFactory(
  patchedFactory: PatchedModuleFactory,
  thisArg: unknown,
  argArray: [module: any, exports: any, require: any],
): any {
  const originalFactory = patchedFactory[SYM_ORIGINAL_FACTORY];
  const [module] = argArray;

  // Restore original factory in webpack's module cache
  if (wreq) {
    for (const wreqInstance of allWebpackInstances) {
      if (wreqInstance.m[module.id]) {
        define(wreqInstance.m, module.id, { value: originalFactory });
      }
    }
  }

  try {
    const result = patchedFactory.apply(thisArg, argArray);
    return result;
  } catch (error) {
    easyLogger(
      "error",
      `Error in patched factory for module ${String(module.id)}:`,
      error as string,
    );
    return originalFactory.apply(thisArg, argArray);
  }
}

// Teams mutates the DOM constantly: batch mutations and call the plugins
// at most once per frame instead of once per mutation.
let changeObservedScheduled = false;
function runOnChangeObserved() {
  changeObservedScheduled = false;
  Object.values(pluginRegistry).forEach((plugin) => {
    if (typeof plugin.onChangeObserved === "function" && plugin.enable) {
      try {
        plugin.onChangeObserved();
      } catch (err) {
        console.error(err);
      }
    }
  });
}

new MutationObserver(() => {
  if (changeObservedScheduled) return;
  changeObservedScheduled = true;
  requestAnimationFrame(runOnChangeObserved);
}).observe(document, {
  childList: true,
  subtree: true,
});

window.addEventListener("DOMContentLoaded", () => {
  if (!isSupportedTeamsHostname(window.location.hostname)) {
    easyLogger("info", `Skipping injection on ${window.location.hostname}`);
    return;
  }

  // execute mainEntry of plugins
  Object.values(pluginRegistry).forEach((plugin) => {
    if (typeof plugin.mainEntry === "function" && plugin.enable) {
      try {
        // Some main entries are async: catch their rejections too
        const result: unknown = plugin.mainEntry();
        if (result instanceof Promise) {
          result.catch((error) =>
            reportPluginError(plugin.name || "unknown", "Startup", error),
          );
        }
        easyLogger(
          "info",
          `Executed main entry of plugin ${plugin.name || "unknown"}`,
        );
      } catch (error) {
        reportPluginError(plugin.name || "unknown", "Startup", error);
      }
    }
  });

  themeManager();
  showWelcomeOrWhatsNew();

  document.documentElement?.setAttribute("data-tbg-injection", "ready");
  easyLogger("info", "TypeScript Injection Successful!");
});

/**
 * First install: welcome message. After an update: link to the release notes.
 */
async function showWelcomeOrWhatsNew() {
  const firstTime = (await getMainSetting("firstTimeInjection")) === null;
  const lastSeenVersion = await getMainSetting("lastSeenVersion");

  if (firstTime) {
    notify.info(
      "Welcome to Teams but (actually) good!",
      "Open the Teams settings to explore the plugins and themes. Need help? Have a look at the documentation.",
      {
        duration: 20000,
        actions: [
          {
            label: "Open the documentation",
            primary: true,
            onClick: () => window.open(DOCS_URL, "_blank")?.focus(),
          },
        ],
      },
    );
    await setMainSetting("firstTimeInjection", false);
  } else if (lastSeenVersion !== TBAG_VERSION) {
    notify.success(
      `Updated to v${TBAG_VERSION}`,
      "Teams but (actually) good was updated. See what changed in this version.",
      {
        duration: 15000,
        actions: [
          {
            label: "What's new",
            primary: true,
            onClick: () =>
              window
                .open(`${REPO_URL}/releases/tag/v${TBAG_VERSION}`, "_blank")
                ?.focus(),
          },
        ],
      },
    );
  }

  if (lastSeenVersion !== TBAG_VERSION) {
    await setMainSetting("lastSeenVersion", TBAG_VERSION);
  }
}
